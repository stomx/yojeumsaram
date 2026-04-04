function getRandomRotation() {
    return (Math.random() * 45) - 22.5;
}

const ARCHIVE_LANG_STORAGE_KEY = 'ys_archive_lang';
const SUPPORTED_TARGET_LANGS = new Set(['en', 'ja', 'zh-Hans', 'fr', 'de', 'es', 'it', 'pt', 'ru']);

let translationController = null;
let popupTranslationController = null;
let applyTranslationsRunId = 0;
let loadingCounter = 0;
const translationCache = new Map();
const warnedMessages = new Set();

function showLoading() {
    const el = document.querySelector('.loading');
    if (!el) return;
    loadingCounter++;
    el.style.display = 'flex';
}

function hideLoading() {
    const el = document.querySelector('.loading');
    if (!el) return;
    loadingCounter = Math.max(0, loadingCounter - 1);
    if (loadingCounter === 0) {
        el.style.display = 'none';
    }
}

function warnOnce(message) {
    if (warnedMessages.has(message)) return;
    warnedMessages.add(message);
    // Requirement: warning-level only, no user-visible error.
    // eslint-disable-next-line no-console
    console.warn(message);
}

function normalizeTargetLang(lang) {
    if (!lang || typeof lang !== 'string') return 'ko';
    const lower = lang.toLowerCase();

    if (lower === 'ko') return 'ko';
    if (lower.startsWith('en')) return 'en';
    if (lower.startsWith('ja')) return 'ja';
    // LibreTranslate exposes Chinese as zh-Hans
    if (lower.startsWith('zh')) return 'zh-Hans';
    if (lower.startsWith('fr')) return 'fr';
    if (lower.startsWith('de')) return 'de';
    if (lower.startsWith('es')) return 'es';
    if (lower.startsWith('it')) return 'it';
    if (lower.startsWith('pt')) return 'pt';
    if (lower.startsWith('ru')) return 'ru';

    return 'ko';
}

function hashOriginalText(text) {
    const str = String(text);
    // FNV-1a 32-bit
    let hash = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
        hash ^= str.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193);
        hash >>>= 0;
    }
    return hash.toString(16).padStart(8, '0');
}

function buildCacheKey(language, originalText) {
    return `${language}:${hashOriginalText(originalText)}`;
}

function getCachedTranslation(cacheKey) {
    if (translationCache.has(cacheKey)) return translationCache.get(cacheKey);
    try {
        const v = localStorage.getItem(cacheKey);
        if (typeof v === 'string' && v.length > 0) {
            translationCache.set(cacheKey, v);
            return v;
        }
    } catch {
        // ignore
    }
    return null;
}

function setCachedTranslation(cacheKey, translatedText) {
    translationCache.set(cacheKey, translatedText);
    try {
        localStorage.setItem(cacheKey, translatedText);
    } catch {
        // ignore quota/storage errors
    }
}

function resolveTargetLang() {
    const stored = (() => {
        try {
            return localStorage.getItem(ARCHIVE_LANG_STORAGE_KEY);
        } catch {
            return null;
        }
    })();

    // Legacy migration: remove old 'auto' value.
    if (stored === 'auto') {
        try {
            localStorage.removeItem(ARCHIVE_LANG_STORAGE_KEY);
        } catch {
            // ignore
        }
    }

    if (stored && stored !== 'auto') {
        const normalized = normalizeTargetLang(stored);
        return normalized === 'ko' || SUPPORTED_TARGET_LANGS.has(normalized) ? normalized : 'ko';
    }

    // First visit: default to the user's browser/phone language and persist it.
    const navLang = (typeof navigator !== 'undefined' && navigator.language) ? navigator.language : 'ko';
    const detected = normalizeTargetLang(navLang);
    const resolved = detected === 'ko' || SUPPORTED_TARGET_LANGS.has(detected) ? detected : 'ko';

    try {
        localStorage.setItem(ARCHIVE_LANG_STORAGE_KEY, resolved);
    } catch {
        // ignore
    }

    return resolved;
}

function protectQuotedSegments(text) {
    const protectedSegments = [];
    const quoteRegex = /“[^”]+”|‘[^’]+’|"[^"]+"|'[^']+'|`[^`]+`/g;
    const replaced = String(text).replace(quoteRegex, (match) => {
        const token = `[[[YS_P${protectedSegments.length}]]]`;
        protectedSegments.push(match);
        return token;
    });
    return { replaced, protectedSegments };
}

function restoreQuotedSegments(text, protectedSegments) {
    return String(text).replace(/\[\[\[YS_P(\d+)\]\]\]/g, (_, indexStr) => {
        const i = Number(indexStr);
        return Number.isFinite(i) && protectedSegments[i] ? protectedSegments[i] : `[[[YS_P${indexStr}]]]`;
    });
}

function chunkTextForTranslation(text, maxChars) {
    const max = Number.isFinite(maxChars) && maxChars > 50 ? maxChars : 900;
    const lines = String(text).split('\n');
    const chunks = [];

    let current = '';
    for (const line of lines) {
        const candidate = current ? `${current}\n${line}` : line;
        if (candidate.length > max && current) {
            chunks.push(current);
            current = line;
        } else {
            current = candidate;
        }
    }

    if (current) chunks.push(current);
    return chunks;
}

async function translateKoToSingle(text, target, signal) {
    const { replaced, protectedSegments } = protectQuotedSegments(text);

    let translatedText;
    try {
        const res = await fetch('/api/translate', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ q: replaced, target }),
            signal,
        });

        if (!res.ok) return { ok: false, text: String(text) };

        const data = await res.json();
        translatedText = (data && typeof data.translatedText === 'string') ? data.translatedText : null;
        if (typeof translatedText !== 'string') return { ok: false, text: String(text) };
    } catch {
        return { ok: false, text: String(text) };
    }

    return { ok: true, text: restoreQuotedSegments(translatedText, protectedSegments) };
}

async function translateKoTo(text, target, signal) {
    if (!text) return '';
    const normalizedTarget = normalizeTargetLang(target);
    if (!normalizedTarget || normalizedTarget === 'ko') return String(text);
    if (!SUPPORTED_TARGET_LANGS.has(normalizedTarget)) return String(text);

    const originalText = String(text);
    const cacheKey = buildCacheKey(normalizedTarget, originalText);
    const cached = getCachedTranslation(cacheKey);
    if (cached) return cached;

    const originalLen = originalText.length;

    // Long text (popup body) can exceed proxy timeout; translate in chunks.
    if (originalLen > 900) {
        const chunks = chunkTextForTranslation(originalText, 900);
        const translatedChunks = [];
        let allOk = true;

        for (const chunk of chunks) {
            // eslint-disable-next-line no-await-in-loop
            const r = await translateKoToSingle(chunk, normalizedTarget, signal);
            if (!r.ok) {
                allOk = false;
                break;
            }
            translatedChunks.push(r.text);
        }

        if (!allOk) {
            warnOnce('[archive-translate] Translation unavailable; showing Korean');
            return originalText;
        }

        const joined = translatedChunks.join('\n');
        setCachedTranslation(cacheKey, joined);
        return joined;
    }

    const single = await translateKoToSingle(originalText, normalizedTarget, signal);
    if (!single.ok) {
        warnOnce('[archive-translate] Translation unavailable; showing Korean');
        return originalText;
    }

    setCachedTranslation(cacheKey, single.text);
    return single.text;
}

async function translateElementText(el, target, signal) {
    if (!el) return;
    if (!el.dataset) return;

    if (typeof el.dataset.ko !== 'string') {
        el.dataset.ko = el.textContent || '';
    }

    const ko = el.dataset.ko;
    const translated = await translateKoTo(ko, target, signal);
    if (signal?.aborted) return;
    el.textContent = translated;
}

function buildLangSelect() {
    const wrap = document.createElement('div');
    wrap.className = 'lang';

    const select = document.createElement('select');
    select.setAttribute('aria-label', 'Language');

    const options = [
        { value: 'ko', label: '한국어' },
        { value: 'en', label: 'English' },
        { value: 'ja', label: '日本語' },
        { value: 'zh-Hans', label: '中文' },
        { value: 'fr', label: 'Français' },
        { value: 'de', label: 'Deutsch' },
        { value: 'es', label: 'Español' },
    ];

    for (const opt of options) {
        const option = document.createElement('option');
        option.value = opt.value;
        option.textContent = opt.label;
        select.appendChild(option);
    }

    // First visit: resolveTargetLang() will pick navigator.language and persist it.
    // try {
    //     const stored = localStorage.getItem(ARCHIVE_LANG_STORAGE_KEY);
    //     const normalized = normalizeTargetLang(stored);
    //     if (stored && options.some((o) => o.value === normalized)) {
    //         select.value = normalized;
    //     } else {
    //         select.value = resolveTargetLang();
    //     }
    // } catch {
    select.value = 'ko';
    // }

    select.addEventListener('change', () => {
        try {
            localStorage.setItem(ARCHIVE_LANG_STORAGE_KEY, select.value);
        } catch {
            // ignore
        }
        applyTranslations();
    });

    wrap.appendChild(select);
    return wrap;
}

function ensureLangUI() {
    const copyright = document.querySelector('header .sideBox');
    if (!copyright) return;
    if (copyright.querySelector('.lang')) return;

    // copyright.insertBefore(buildLangSelect(), copyright.firstChild);
}

function startNewTranslationSession() {
    if (translationController) {
        translationController.abort();
    }
    translationController = new AbortController();
    return translationController.signal;
}

function startNewPopupTranslationSession() {
    if (popupTranslationController) {
        popupTranslationController.abort();
    }
    popupTranslationController = new AbortController();
    return popupTranslationController.signal;
}

function abortPopupTranslationSession() {
    if (!popupTranslationController) return;
    popupTranslationController.abort();
    popupTranslationController = null;
}

async function translatePopupNow(target, signal) {
    await Promise.all([
        translateElementText(document.querySelector('.popup .wrap .topic h5'), target, signal),
        translateElementText(document.querySelector('.popup .wrap .topic h2'), target, signal),
        translateElementText(document.querySelector('.popup .wrap .topic pre'), target, signal),
    ]);
}

function applyTranslations() {
    ensureLangUI();

    const target = resolveTargetLang();
    const signal = startNewTranslationSession();

    const runId = ++applyTranslationsRunId;
    const shouldShowLoading = target !== 'ko';
    if (shouldShowLoading) showLoading();

    (async () => {
        try {
            // Latest card (above-the-fold)
            await Promise.all([
                translateElementText(document.querySelector('.card.letter b'), target, signal),
                translateElementText(document.querySelector('.card.letter p'), target, signal),
            ]);

            // If popup is open, translate its current content (avoid Korean flash).
            if (document.documentElement.classList.contains('popupON')) {
                const topic = document.querySelector('.popup .wrap .topic');
                const popupSignal = startNewPopupTranslationSession();
                if (topic && target !== 'ko') topic.style.visibility = 'hidden';
                await translatePopupNow(target, popupSignal);
                if (topic) topic.style.visibility = '';
            }

            // Button list titles: translate first chunk while showing loader, then finish in background.
            const titles = Array.from(document.querySelectorAll('.before button h3'));
            const firstChunk = titles.slice(0, 12);
            await Promise.all(firstChunk.map((el) => translateElementText(el, target, signal)));

            let i = firstChunk.length;
            const chunk = () => {
                if (signal.aborted) return;
                const end = Math.min(i + 12, titles.length);
                for (; i < end; i++) {
                    // eslint-disable-next-line no-loop-func
                    translateElementText(titles[i], target, signal);
                }
                if (i < titles.length) setTimeout(chunk, 0);
            };
            chunk();
        } finally {
            if (shouldShowLoading && runId === applyTranslationsRunId) {
                hideLoading();
            }
        }
    })();
}

const ART_IMAGE_EXTS = ['jpg', 'png', 'gif', 'jpeg', 'webp'];
const artImageUrlCache = new Map();

function tryLoadImage(url) {
    return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => resolve(true);
        img.onerror = () => resolve(false);
        img.src = url;
    });
}

async function resolveArtImageUrl(baseUrlWithoutExt) {
    if (artImageUrlCache.has(baseUrlWithoutExt)) {
        return artImageUrlCache.get(baseUrlWithoutExt);
    }

    for (const ext of ART_IMAGE_EXTS) {
        const url = `${baseUrlWithoutExt}.${ext}`;
        // eslint-disable-next-line no-await-in-loop
        const ok = await tryLoadImage(url);
        if (ok) {
            artImageUrlCache.set(baseUrlWithoutExt, url);
            return url;
        }
    }

    artImageUrlCache.set(baseUrlWithoutExt, null);
    return null;
}

// artData 기반으로 div.before에 버튼 동적 생성
function generateButtons() {
    const beforeDiv = document.querySelector('.before');

    // artData를 역순으로 반복
    for (let index = artData.length - 1; index >= 0; index--) {
        const data = artData[index];
        const button = document.createElement('button');
        button.type = 'button';
        button.onclick = () => { showDetail(index); };

        const h3 = document.createElement('h3');
        h3.textContent = data[1];
        h3.dataset.ko = data[1];

        const img = document.createElement('img');
        const shortDate = data[0].replace(/-/g, '').slice(2);
        const baseUrl = `./common/images/art/${shortDate}/001`;
        resolveArtImageUrl(baseUrl).then((url) => {
            if (url) img.src = url;
        });

        button.appendChild(h3);
        button.appendChild(img);
        beforeDiv.appendChild(button);
    }
}

// spread-container에 artData 기반으로 카드 동적 생성
function generateCards() {
    const container = document.querySelector('.spread-container');
    container.innerHTML = ''; // 기존 내용 제거

    // 가장 최신 항목(마지막 인덱스)을 첫 번째에 배치
    const latestIndex = artData.length - 1;
    const latestData = artData[latestIndex];

    // letter 카드 생성
    const letterCard = document.createElement('div');
    letterCard.className = 'card letter';
    const button = document.createElement('button');
    button.type = 'button';
    button.onclick = () => { showDetail(latestIndex); };

    const b = document.createElement('b');
    b.textContent = latestData[1];
    b.dataset.ko = latestData[1];

    const p = document.createElement('p');
    p.textContent = latestData[2];
    p.dataset.ko = latestData[2];

    // UI label: NOT a translation target
    button.setAttribute('data-more', '더보기');

    button.appendChild(b);
    button.appendChild(document.createTextNode('\n'));
    button.appendChild(p);
    letterCard.appendChild(button);
    container.appendChild(letterCard);

    // 이미지 카드들 생성
    const shortDate = latestData[0].replace(/-/g, '').slice(2);
    for (let i = 1; i <= 10; i++) {
        const img = document.createElement('img');
        img.className = 'card';
        img.alt = 'card';
        container.appendChild(img);

        const baseUrl = `./common/images/art/${shortDate}/${String(i).padStart(3, '0')}`;
        // eslint-disable-next-line no-loop-func
        resolveArtImageUrl(baseUrl).then((url) => {
            if (url) {
                img.src = url;
            } else {
                img.remove();
                distributeCards();
            }
        });
    }
}

// DOM 로드 후 카드 생성
document.addEventListener('DOMContentLoaded', generateCards);

// DOM 로드 후 버튼 생성
document.addEventListener('DOMContentLoaded', generateButtons);

// DOM 로드 후 번역 UI 및 번역 적용
document.addEventListener('DOMContentLoaded', () => {
    // Make sure generateCards/generateButtons have run.
    setTimeout(() => {
        applyTranslations();
    }, 0);
});



const artData = [
    ["2025-08-29", "은하수와 견우-직녀", "하늘에서 소를 치는 ‘견우(牽牛)’와 베를 짜는 ‘직녀(織女)’는, 달콤한 신혼에 빠져 일은 안하고 매일 놀기만 했답니다.\n화가 난 옥황상제는 부부의 연이 아니라 하며, 결국 은하수를 사이에 두고 각각 동쪽-서쪽으로 쫒아내버렸죠. \n그리고 칠월칠석 하루만 만날 수 있게 했습니다.\n하지만 은하수가 막혀 건너지 못하고 하염없이 울다보니, 까마귀와 까치가 은하수에 오작교를 놓아주었고, 그 덕분에 만날 수 있었답니다.\n5세기 때 그려진 북한 덕흥리의 고구려 고분 벽화에도 ”견우직녀도”가 있는데, 은하수가 대각선으로 길게 그려져 있답니다.\n그리스 신화 속에서는, 여신 헤라의 젖이\n견우성(Altair)과 직녀성(Vega) 사이로 흘러넘쳐서 'Milky Way 은하수'가 만들어졌다고 합니다.\n밤하늘을 수놓는 “은하수 (미리내)”에는 2~4천억개의 별이 모여 있답니다.\n전세계 곳곳에서 촬영된 은하수를, 오늘 칠월칠석날에 감상하세요."],
    ["2025-08-30", "Max Liebermann (1847~1935)", "베를린의 랜드마크인 브란덴부르크 게이트의 바로 옆집에 살았던 '막스 리베르만'은 인상주의 회화를 적극 받아들인 독일 화가입니다.\n처음엔 어두운 색조로 시골 풍경과 노동자의 모습을 그리다가, 7년간 파리에서 공부하고 온 후에는 밝은 색조로 바뀌었답니다.\n이때부터는 시민들의 여가 생활 모습을 많이 그렸습니다. 인기도 있었고 승승장구했죠.\n하지만 1차대전이 끝난 후, 그는 유태인이라는 이유로 독일답지 않은 회화라는 비난을 받기 시작하죠.\n그리고 어느날 공직에서 물러나고 은둔생활을 하다가 생을 마쳤습니다.\n2차대전이 끝나고도 오랜 시간동안 잊혀져 있다가, 20세기 말이 되어서야 사람들은 다시 그의 작품을 찾기 시작했답니다."],
    ["2025-08-31", "Nicolas de Staël (1914~1955)", "러시아 출신의 프랑스 화가 '니콜라 스탈'은, 서정적인 추상화로 진가를 인정받은 성공화가입니다.\n하지만 젊은 시절의 그는 존재감없는 화가였습니다.\n전쟁과 가난 속에서 희망도 없는 그림을 그리던 화가의 아내 '자닌'마저 산후 영양실조로 세상을 떠나고 말죠.\n좌충우돌하던 화가는, 그림스타일을 바꿉니다.\n자신의 길을 찾기 위해 선택한 방식은 '임파스토 Impasto 방식', 쉽게 말해 떡칠하기입니다.\n물감을 두껍게 칠해 강한 질감을 표현하는 방식이죠.\n나이프뿐 아니라 주걱까지 사용해 문지르고 깎아내고 떡칠을 하며 캔버스를 밀어붙었죠.\n화려한 색감엔 긴장감도 담았습니다.\n드디어 인정을 받았고, 그는 더이상 가난한 화가가 아니었습니다.\n하지만 41살의 어느날, 그를 억척스럽게 비난하던 평론가와의 만남 이후, 그는 11층 스튜디오 테라스에서 뛰어내리고 말았답니다."],
    ["2025-09-01", "김병종 (1953~ )", "남원에서 태어난 '김병종'은 동양과 서양, 전통과 현대를 아우르는 독자적 화풍의 화가입니다.\n대학미전 대통령상 수상, 신춘문예 미술평론과 희곡 부문 당선, 동양철학박사, 서울대 동양화과 교수 등 화려하고 다양한 경력이 그의 작품에 녹아져 있습니다.\n민족의 자의식을 유지하면서 자유롭고 역동적인 '자연과 생명'을 거침없이 표현하고 있죠.\n두꺼운 닥종이에다 두툼하게 물감을 칠해 풍부한 질감이 느껴지며, 강한 생명력이 전해집니다.\n세계 여러 곳의 정취를 글과 그림으로 기록한 '화첩기행'을 여러권 펴내기도 했습니다."],
    ["2025-09-02", "Moise Kisling (1891~1953)", "폴란드 크라쿠프 출신의 '모이즈 키슬링'이 파리로 온 건 스무살 때였습니다.\n파리의 몽파르나스에서 피카소도 만나고, 모딜리아니도 만나서 친하게 지냈답니다.\n키슬링이 주로 그렸던 작품 주제는, 초상화와 꽃 그리고 누드였죠.\n특히 몽환적인 분위기의 초상화는 인물의 무표정이 특징입니다.\n1차대전 때 자원입대하여 프랑스 시민권을 받았고, 2차대전이 일어나자 유대인이었던 자신의 안전 때문에 미국으로 잠시 피난가서 계속 그림을 그렸답니다.\n'키슬링'과 '모딜리아니'는 어느날 아틀리에를 방문한 시인 '장 콕토'를 앉혀두고, 각각의 시각으로 초상화도 그렸습니다.\n그들은 하나의 캔버스에다 정물화를 함께 그리기도 하고, 초상화도 그려주면서, 죽을 때까지 서로의 예술적 교류를 굳게 이어갔답니다."],
    ["2025-09-03", "Louise Bourgeois (1911~2010)", "현대미술의 거장 '루이스 부르주아'는 일명 '거미 엄마'로 불립니다.\n높이 9m의 거대한 청동 거미 '마망 Maman (엄마)'이 대표 조각품이죠.\n파리의 태피스트리 기술자 집안에서 자란 그녀 작품에는, 어릴 적 겪었던 트라우마가 담겨있습니다.\n아버지가 가정교사와 바람이 나자 커다란 배신감을 갖게되었죠.\n어린 루이스는 스페인독감에 걸린 엄마를 간호하고, 엄마 대신 태피스트리 도안작업도 했습니다.\n엄마가 세상을 떠나자 그녀는 평생 버림받았다는 생각을 합니다. 대학에서 수학을 전공했지만 미술공부를 시작하게되죠.\n그녀의 거미는 '실을 짜서, 태피스트리(거미줄)를 만들고, 새끼를 기르고 보호하는 모성'을 상징합니다.\n그래서 '마망'의 가운데에는, 대리석 알이 들어있는 주머니가 있답니다.\n거미 조각을 비롯해 그녀가 그렸던 많은 작품들에는 모두 그녀 삶에 관한 자전적 이야기가 담겨 있습니다."],
    ["2025-09-04", "강요배 (1952~ )", "제주 화가 '강요배'는 풍경의 핵심만을 잡아내어 드라마틱하게 표현합니다.\n제주의 하늘과 바다, 동식물과 바람 등은 작가의 느낌이 진하게 담겨 '강요배표 제주 풍경'으로 전달되죠.\n삶의 풍파는 자연 앞에서 격렬하게 휘날리기도 하고, 어루만져지기도 합니다.\n투박한 질감과 강요배 화백의 옹골찬 붓질이 느껴지는, 다양한 제주 풍경을 감상하세요."],
    ["2025-09-05", "Lyonel Feininger (1871~1956)", "독일인 부모 아래 미국에서 태어난 '파이닝거'는 20세기 전반기에 유행하던 여러가지 미술사조들을 모두 응용하여 자신의 스타일을 만들었습니다.\n그의 작품에는 표현주의도 있고, 입체주의도 있으며, 추상도 있답니다.\n변화무쌍한 20세기처럼 무척 다양한 화풍을 가지고 있죠.\n교회와 집, 거리 풍경 등을 많이 그렸는데, 직선을 사용해 면을 분할하고, 빛이 교차되는 것에 모티브를 얻었답니다.\n하늘도, 구름도, 기하학적 형태로 쪼개진 것이 특이합니다."],
    ["2025-09-06", "Edward Hopper (1882~1967)", "'에드워드 호퍼'는 미국을 대표하는 사실주의 화가입니다.\n도시의 감성과 고독한 정서를 자신만의 시선과 미학으로 그려냈으며, 미국이 가장 사랑한 화가였습니다.\n밤 늦은 시간 뉴욕의 식당에 앉은 네 인물은 대화없이 각자의 생각에 잠겨 있습니다.\n따뜻한 조명 아래 함께 있지만, 서로 고립된 단절감을 투영하는 호퍼의 대표작입니다.\n그는 20세기 미국 사회의 급격한 도시화와 산업화를 배경으로, 그 속에서 살아가는 개인의 내면을 조용하지만 강하게 그려냈습니다.\n빛과 그림자의 극적인 대비가 있고, 닫힌 건물 속에 고립된 듯한 인물은 느리면서 심리적 거리감이 느껴집니다.\n하지만 그림을 오래 바라볼수록, 그 안의 고요한 긴장과 정서의 밀도는 더욱 선명해집니다."],
    ["2025-09-07", "Keith Haring (1958~1990)", "어릴 적 낙서를 많이 하고 만화를 그리던 소년은, 어른이 되어서 뉴욕의 지하철 빈 광고판에다 분필로 즉흥적인 그림을 그렸답니다.\n건물 담벼락에 그림을 그려 경찰에 붙잡히기도 했죠.\n하지만 그가 만들어낸 거리 미술 작품은 우중충하던 뉴욕 지하철의 분위기를 바꾸었고 시민들의 마음을 사로잡았답니다.\n하루 40여개씩 '지하철 드로잉'을 제작하던 '키스 해링'은, 점점 사람들과 소통하는 방법을 알게되죠.\n빠르고 리드미컬한 선에다 에너지를 담아서 독특한 팝아트로 발전시켰습니다.\n얼굴없는 사람과 짖는 개, 빛나는 아기 등 활기차고 대담한 캐릭터를 통해 메시지도 담았습니다.\n인종차별이나 전쟁, 약물중독 등에 대한 외침이 있고, 사랑과 평화를 간단명료하면서도 선명한 이미지로 표현했답니다.\n짧은 생을 살았지만, '키스 해링'은 뉴욕의 길거리 낙서를 예술로 끌어올렸고, 지금도 대중과 소통하고 있습니다."],
    ["2025-09-08", "Marianne Stokes (1855~1927)", "오스트리아에서 태어난 '마리안느'는, 프랑스의 미술가 마을 '퐁타방 Pont-Aven'에서 영국 화가 '아드리안 스톡스'를 만나 결혼했습니다.\n그들은 덴마크의 예술가 마을 스카겐에서 많은 화가들과 함께 그림을 그렸으며, '크뢰이어'가 그녀의 초상화를 그리기도 했답니다.\n'스톡스' 부부에겐 아이가 없었기에 여행을 다니며 공동전시회도 열었죠. 동유럽에서 오래 지냈는데, 특히 두브로브니크의 아름다움에 반해 부부가 많은 작품을 남겼습니다.\n남편은 두브로브니크의 달마시안 해변 풍경을 주로 그렸으며, 마리안느는 종교 주제의 초상화에 집중했죠.\n대표작 '성모자상'에서 성모가 입은 빨간 망토 역시 크로아티아의 전통복식이랍니다. 이 그림은 영국에서 우표로까지 만들어졌답니다.\n그녀가 그린 소녀들의 초상화에서는 크로아티아, 루마니아, 슬로바키아, 헝가리 등 동유럽의 전통의상을 다양하게 감상할 수 있습니다."],
    ["2025-09-09", "유영국 (1916~2002)", "경북 울진 출신의 1세대 서양화가 '유영국'은 한국 모더니즘과 추상미술의 선구자입니다.\n작가는 선과 면, 형태와 색을 활용해 작품에 강한 에너지를 담고 있습니다.\n짙은 원색 바탕에 드리운 화려한 밝은 빛과 첩첩이 겹쳐지는 곡선의 변주가 미묘한 리듬감을 만들고 있습니다.\n장엄한 산맥과 깊은 바다, 붉은 태양 등을 연상시키는 그의 작품에서는 뛰어난 조형미가 느껴집니다.\n특히 산을 테마로 한 작품들이 많은데, 유영국 화백은 이렇게 얘기합니다.\n'산에는 뭐든지 다 있다. 봉우리의 삼각형, 능선의 곡선, 원근의 단면, 다채로운 색 . . .'"],
    ["2025-09-10", "변월룡 (1916~1990)", "연해주 유랑촌에서 태어난 '변월룡 Пен Варлен'은, 한국계의 소련 화가입니다.\n어려서부터 그림에 탁월한 재능을 보이자, 동네 한인들이 돈을 모아 큰 도시로 유학을 보냈답니다.\n그 때 고려인 강제이주가 시작되어, 가족들은 모두 우즈베키스탄으로 갔죠.\n남아있던 변월룡은 점차 실력을 인정받아, 소련 최고의 미술대학 교수가 되었답니다.\n그리고 한국전쟁이 끝난 후, 북한 평양미술대학의 학장으로 파견되었습니다.\n초상화의 대가인 그는 최승희 등 많은 예술인들을 캔버스에 담았고, 금강산과 개성의 풍경도 묘사했습니다.\n다시 레닌그라드로 돌아온 그는 거센 바람 속에서도 굳건히 서있는 한반도의 소나무를 자주 그렸습니다.\n화가의 마지막 작품은 까만 치마와 하얀 무명저고리를 입은 어머니의 모습. 그 어머니 옆에는 장독 하나가 듬직하게 놓여 있습니다."],
    ["2025-09-11", "Odilon Redon (1840~1916)", "[르동의 꽃과 나비]\n프랑스의 '오딜롱 르동'은 대표작 '웃는 거미'처럼 어둡고 괴기한 스타일의 흑백 그림만을 그리던 상징주의 화가였습니다.\n하지만 늦은 나이로 결혼을 한 후에는, 자연 속의 작은 아름다움을 찾아 꽃과 나비를 화려하게 많이 그렸습니다.\n그가 그린 꽃들은 색채가 화려하기 그지없고, '르동'의 나비는 어디에도 얽매이지 않고 자유롭게 날고 있습니다.\n나비는 계절의 전령이며, 연인들의 사랑이고, 지상에서 영원으로 올라가는 영혼이죠.\n그가 나비를 많이 그린 건, 자신을 나비와 동일시하여 자신의 참된 존재를 보려고 한 것으로 해석됩니다.\n작품 '나비의 꿈'에는, '꿈 속에서 내가 나비가 되어 훨훨 날아다녔다' 고 하는, '장자'의 '호접몽(胡蜨夢)' 환상이 담겨져있는 듯합니다."],
    ["2025-09-12", "Josef Mánes (1820~1871)", "체코 프라하에서 태어난 '요제프 마네스'는 아버지도, 삼촌도, 형도, 누나도 모두 그림을 그리는 화가 가문에서 자랐습니다.\n그는 풍경화와 인물화, 풍속화 등 다양한 장르의 그림을 그렸죠.\n그의 작품 중에서도 사람들이 가장 많이 관람하는 작품은, 옛 시청 건물에 있는 '프라하 천문시계의 달력판' 그림입니다.\n프라하의 랜드마크인 이 천문시계는 600년 전에 만들어졌으며, 지금도 수많은 관광객들이 천문시계의 퍼포먼스를 구경하고 있죠.\n이 시계의 대대적인 수리를 하던 1866년, 화가는 시계의 아랫판에다 당시 농민들이 계절에 따라 어떤 일을 해야하는지를 그려두었답니다.\n프라하 블타바강의 여러 다리 중에서, 유명한 카를교 옆에 있는 다리는 화가의 이름을 따서 '마네스 다리'라고 이름 붙여졌습니다.\n프라하의 대표적인 공연장 루돌피눔과 프라하성을 연결하는 다리입니다. "],
    ["2025-09-13", "Felix Vallotton (1865~1925)", "인상파 이후 좀더 진취적인 미술을 갈구하던 몇몇 화가들이, 고갱의 작품에 영향을 받아 '나비파 Les Nabis' 그룹을 만듭니다.\n그들은, 작품의 색채와 형태는 작가의 해석에 따라 결정되어야 한다고 주장했죠.\n그 중 스위스 출신의 '발로통'은 목판화로 재능을 발휘하다가, 나비파에 합류하면서 신비로운 색채로 풍경을 담았습니다.\n그의 작품은 평면적인 형태와 색채, 깔끔한 윤곽선이 특징입니다.\n그의 작품 중 '공놀이 하는 어린이'는 프랑스 초등학교 1학년 교과서의 표지로 사용되고 있답니다.\n대표작 '물놀이하는 여인'은, 젊은 두 여인을 사이에 두고 그들의 젊음을 시기하는 중년 여성과 젊음을 동경하는 소녀를 상징주의 기법으로 그렸습니다."],
    ["2025-09-14", "신명연 (1808~1886)", "조선 말기의 화가 '애춘 신명연' (靄春 申命衍)은 17세에 알성무과에 급제한 뒤 군사와 관련한 무관의 관직을 지냈지만, 시·서·화에 재능이 뛰어났습니다.\n부친에게서 글과 그림을 배웠고, 청나라 화풍을 공부하여 19세기 조선의 화단에 참신한 미감을 가져왔습니다.\n그가 많이 그린 화조화(花鳥畫)는 사실적이며 섬세하고, 화사한 색감이 두드러집니다.\n평생 관직에 있으면서 놓지않은 그의 붓 끝에서 연꽃, 난초, 국화, 백합, 수국, 양귀비, 옥잠화, 금낭화 등이 피어납니다."],
    ["2025-09-15", "Maximilien Luce (1858~1941)", "프랑스의 가난한 집안에서 태어난 '막시밀리앙 루스'는, 목판화 가게에서 일을 하다가 목판기술을 먼저 익혔고, 그 후 회화에 전념하게 되었습니다.\n점묘화법을 접하고서 큰 감동을 받았으며, 신인상주의에 참여했죠.\n파리의 번화가와 공장, 부둣가의 풍경 등 산업화되어가는 도시와 그 시대의 풍경을 붓 끝에 담아냈습니다.\n파리 거리의 많은 사람들 움직임은 동적이지않고 정적으로 보이는데, 그 순간의 서정성을 포착해서 차분한 색감으로 그림에 담았기 때문입니다. "],
    ["2025-09-16", "민경갑 (1933~2018)", "한국 채색화의 대가 '민경갑' 화백의 작품에서는, 웅장한 위엄 속에 고요히 서있는 자연의 평화가 느껴집니다.\n태고적부터 있었을 듯한 신비로운 산봉우리와 간결하면서도 지극히 절제된 산 능선의 표현이 시선을 사로잡고 있습니다.\n그는 한국적인 이미지를 만들기 위해 수십년간 쉽없이 변모했답니다.\n자연과의 '조화'에서 '공존'의 철학을 담았으며, 토속적인 '샤머니즘'에서 '無의 세계'로 승화했죠.\n군더더기 없이 과감하게 생략된 화면과 기학학적인 평면 구도, 그리고 강렬한 색채가 민경갑 화백이 그린 채색한국화의 특징입니다."],
    ["2025-09-17", "Frida Kahlo (1907~1954)", "짙은 갈매기 눈썹과 강렬한 눈빛의 멕시코 화가 '프리다 칼로'는 18살 때의 교통사고로 35번이나 수술하는 등 평생을 고통스럽게 살았습니다.\n하지만 훗날 그녀가 회고한 더 끔찍한 사고는, 남편 '디에고 리베라 (Diego Rivera)'였다고 합니다.\n22살 때에 자신의 우상이었던 멕시코 미술계의 거장, 디에고의 세번째 부인으로 결혼했으나, 디에고의 문란한 사생활로 엄청난 정신적 고통을 받았습니다.\n디에고는 프리다의 여동생까지 범하는 바람둥이였죠.\n하지만 프리다는 오히려 삶에 대한 강한 의지를 그녀의 작품으로 승화시켰습니다.\n오늘날 '프리다 칼로'는 20세기 초현실주의와 페미니즘의 아이콘이 되었죠.\n그녀가 세상을 떠난 후, 멕시코 정부는 그녀의 모든 작품을 국보로 지정했답니다."],
    ["2025-09-18", "Eva Gonzales (1849~1883)", "'에바 곤잘레스'는 파리의 예술가 집안에서 자라, 19세기 말 그 어려운 시기에 여성으로서 화가가 되었습니다.\n'마네'의 제자로 그림을 배웠으나, 오히려 마네가 그녀를 그린 초상화 때문에 그녀는 화가로서 빛을 보지 못했답니다.\n마네의 그림 속 '에바'는 이젤 앞에 앉아 그림 그리는 모습으로 묘사되었는데, 뻣뻣한 자세와 비싼 드레스 때문에 부정적인 이미지의 화가로 인식되어 버렸죠.\n이후 마네보다 더 부드럽고 섬세한 붓 터치가 담긴 자신만의 스타일을 선보이면서 인정받게 되었답니다.\n비교적 짧은 생을 살았지만 유화와 파스텔을 사용하여 풍경화와 인물화를 많이 그렸습니다. "],
    ["2025-09-19", "Jean Michel Basquiat (1960~1988)", "미국의 ‘검은 피카소’로 불린 '바스키아'는 8년이라는 짧은 기간동안 활동하고, 27살에 세상을 떠난 비운의 천재 아티스트입니다.\n스프레이, 마커, 오일, 크레용 등으로 뉴욕 소호 거리에 낙서 그림을 그리는 '세이모(SAMO : Same Old Shit, 흔해 빠진 쓰레기)' 그룹에서 활동했습니다.\n'앤디 워홀'의 소개로 단숨에 뉴욕 화단의 중심에 진입했고, 두 사람은 협업 작품도 많이 남겼습니다.\n그의 작품은 아프리칸 아메리칸 문화, 푸에르토리코 문화, 그리고 도시적인 환경에서의 경험 등 다양한 주제를 다뤘으며, 그림과 글씨, 독특한 도안, 그리고 선명한 색채가 특징입니다.\n비극적인 분위기 속에서도 유머를 잃지 않는 정서가 바스키아 예술의 핵심이랍니다."],
    ["2025-09-20", "강세황 (1713~1791)", "김홍도의 스승인 강세황은 조선시대의 뛰어난 화가이면서, 예순 넘은 나이에 과거급제하여 한성부 판윤 (서울시장)까지 지낸 문인입니다.\n남산 자락의 양반가에서 태어났지만 당파싸움에 집안은 몰락하고, 강세황은 처가가 있는 안산으로 옮겨가 30년을 살았습니다.\n환멸을 느낀 강세황은 벼슬길을 포기하고 오직 시·서·화(詩書畵)에만 몰두하였죠.\n마흔살 무렵 그는 안산 한 동네에 살던 여덟살 아이에게 그림을 가르친답니다. \n바로 김홍도이죠.\n맑고 담백한 채색으로 아름다움을 자아내는 강세황의 대표작은, 옥색 도포차림 '자화상'입니다.\n송도(개성)를 돌아보고 그린 '영통동 입구'는 실험정신이 돋보이는 독특한 작품입니다.\n붓을 옆으로 뉘어 점을 찍어 음영을 만들었고, 커다란 바위는 먹의 번짐 효과를 주어 무게감을 강조했습니다.\n색깔의 농도로 입체감을 표현하는 음영법과 원근법 등 조선 최초로 서양화 기법을 사용한 걸작입니다."],
    ["2025-09-20", "손일봉 1906-1985", "경주 출신. 1928년 경성사범학교를 졸업하였다. 재학시절부터 그림에 재능이 나타나서 선전(鮮展 : 조선미술전람회)에 입선 1회, 특선 3회를 기록하였으며, 졸업 후 일본으로 건너가서 동경 우에노미술학교(上野美術學校)를 졸업하였다.\n일본에서는 제전(帝展)과 광풍회전(光風會展)을 중심으로 활약하였으며, 10여년을 북해도(北海道)에서 보냈다. 광복 후 경주에서 생활하는 동안은 고등학교 교사, 고등학교 교장을 지내 작가생활을 거의 하지 못했으며, 정년퇴직 후 세종대학교 회화과 교수로 재직하면서 비로소 본격적인 작가생활로 접어들게 되었다.\n그의 회화작품의 특징은 인물이나 정물, 풍경 등 구체적인 대상물을 선택하여 그것을 사실적으로 묘사하되 묘사의 범위를 최대한 축약시켜 빠르고 큰 붓으로 작업하는 데에 있다. 국전 초대작가, 신미술회(新美術會) 회원으로 활약하였다.\n손일봉은 한국 아카데미즘을 대표하는 작가이다. 부드럽고 온화한 필치와 색조로 전개되는데 그의 풍경화는 자연주의적 사실주의에 바탕을 둔 시각과 내면적 감정표현이 조화를 이루고 있다.\n평범한 주변의 소재를 뛰어난 심미안과 표현기법으로 작품화하여 실재감을 느낄 수 있게 한다. 1970년대에 들어오면서 인물화나 정물화에서 풍경으로 주제를 옮겨 새로운 조형적 효과를 자아내고 있다.\n지금 국립현대미술관 ’광복80주년 향수, 고향을 그리다‘에서 만나 볼 수 있다"],
    ["2025-09-21", "[오필리어 Ophelia]", "사랑하는 햄릿이 자신의 아버지를 죽인 사실을 알고는 절망에 빠져 강물에 몸을 던져버린, 셰익스피어 비극의 여인입니다.\n아버지와 연인 사이에서 갈등하다 죽음을 택한 오필리어의 운명을 많은 화가들이 그림으로 표현했습니다.\n​문학에서는 당연 햄릿이 주연이지만 몇 장면 등장하지 않는 오필리어가 19세기 미술계에선 더 인기 있었답니다. 순수한 영혼을 가졌지만 슬프고 아름다운 주인공이었죠.\n​1852년 영국의 '밀레이'가 그린 오필리어는, 꺾은 꽃을 손에 쥐고 물 위에 누운 채 삶과 죽음의 경계에 있습니다.\n​대단한 반향을 일으킨 이 그림을 시작으로, 들라크루아, 르동, 워터하우스 등 화가들의 작품과 영화 오필리어, 그리고 '밀레이' 그림에 영감을 받은 Gucci 콜렉션까지 다양한 '오필리어'를 만나보세요."],
    ["2025-09-21", "권진호1915-1951.", "경북 영주 출신으로, 지역 최초의 모더니스트로 불리며 한국 근대 미술사에서 중요한 역할을 했다. 대구농림학교 재학 중 미술부 활동을 하며 두각을 나타냈다. 졸업반이던 1934년, 조선미술전람회에서 유화 작품으로 입선하며 화가로서의 재능을 인정받았다. 이후 교직 생활을 하면서도 네 차례 더 조선미술전람회에 입선했다.\n근대 서양화 기법을 사용하여, 당시의 일상적인 풍경과 사람들의 모습을 담아냈다. 피난길에도 가장 먼저 그림들을 챙길 정도로 그림에 대한 열정이 남달랐다고 전해집니다. \n한국 미술사의 근대기에 다른 지역에서는 유화가 중심이었으나, 대구는 수채화의 발상지라고 할 정도로 수채화의 보급과 확산이 빨랐다. 국립현대미술관 광복 80주년 ‘향수, 고향을 그리다’ 전시회에는 그의 작품 두 점이 전시되어있다. 1930년 종이에 수채물감으로 그림 ‘거리 풍경’...기모노 차림을 한 여인들도 보인다. 가게에 내걸린 태극기는 해방 훙에 가필한 것으로 보인다. 두 번째 작품 ‘언덕길’은 최근에 발굴된 그의 작품으로 마분지의 일종인 자보루지에 그린 불투명화법\nhttps://share.google/bNZesSTUE2ZS7LUru"],
    ["2025-09-22", "Harold Harvey (1874~1941)", "영국의 남쪽 바닷가 마을에서 자란 '헤럴드 하비'는 고향의 풍경을 주로 그린 화가입니다.\n파리 유학 2년을 빼고는, 평생을 고향 콘월에서 지낸 토박이입니다.\n고향에 대한 애정과 일상의 소박한 감성을 화폭에 담았죠.\n특히 바다에서 노는 아이들과 일하는 어부, 농부들을 많이 그렸답니다.\n밝은 색채와 단순한 구성, 바른 붓터치가 특징입니다.\n그의 작품에는 어촌마을의 삶을 품어안고 사는 사람들의 소박하고 정겨운 감성이 담겨있습니다."],
    ["2025-09-23", "압생트 Absinthe", "19세기 말, 가난한 예술가들의 동반자가 되었던 술이 '압생트'입니다. 싸고 독해서 매우 대중적인 술이었죠.\n고흐 고갱 드가 마네 모딜리아니 피카소 등 당시의 화가들이 지독한 압생트 애주가였습니다.\n귀족 가문의 로트렉은 압생트에 코냑을 섞어 폭탄주로 마셨다고 하네요.\n화가뿐 아니라 랭보와 보들레르 같은 시인 등 몽마르트를 중심으로 한 예술가들에게 많은 영감을 가져다준 압생트는, 환각증상을 일으킨다 하여 '초록 요정'이라고도 불리었습니다.\n200여 년 전, 내로라하던 화가들의 '초록 요정'들을 만나보세요."],
    ["2025-09-24", "Henri Le Sidaner (1862~1939)", "마네와 모네 등 인상파 화가들의 영향을 많이 받은 '시다네르'는 정원이라든지 식탁 등을 소재로 깊은 미적 감각을 담아냈습니다.\n특히 모네의 정원 지베르니에 감명받아 자신도 파리 외곽 제르베로아 Gerberoy에 있는 중세시대의 성을 구입해 그곳에서 그림을 그럈답니다.\n인상주의와 점묘, 파스텔 톤의 차분한 색상을 사용하여 자신의 스타일을 완성시켰죠.\n고르지 않고 얼룩덜룩한 붓놀림이 큭징적이며, 꽃으로 뒤덮인 벽과 창은 평온하면서도 신비한 분위기를 전해주고 있습니다."],
    ["2025-09-25", "Felice Giordano (1880~1964)", "이탈리아의 아름다운 바다, 나폴리에서 태어나고 자란 '펠리체 조르다노'는 고향의 바다 풍경을 많이 그린 화가입니다.\n자신만의 그림 스타일로 이탈리아 전지역에서 인정받고, 해외 전시회도 열면서 상도 많이 받고 널리 알려지게 되었죠.\n나폴리와 베니스, 그리고 나폴리 항구 앞에 있는 카프리 섬에 살면서 섬마을 풍경과 사람들을 캔버스에 담았습니다."],
    ["2025-09-26", "박고석 (1917~2002)", "선명하고 굵은 붓 터치, 산과 바위가 무게감있게 배치된 박고석의 작품은 한국의 야수파 화풍입니다.\n평양에서 태어난 화가는 피난시절 부산에서 고향 친구 이중섭을 만나 밤새 술 마시며 그림 그렸는데, 이때 이중섭의 은박지 그림을 불쏘시개로 수제비를 끓여먹었다는 일화도 있죠\n1960년대부터는 한국의 명산들을 찾아다니며, 저마다의 특성을 화폭에 담았습니다.\n화가의 처남인 건축가 김수근은 매형 박고석과 누나를 위해 명륜동 언덕배기에 '고석공간 古石空間'이라는 벽돌집을 짓기도 했답니다."],
    ["2025-09-27", "모네의 뮤즈 _ 카미유", "'모네 (1840~1926)'가 전문 모델이었던 '카미유 (1847~1879)'를 처음 만난건 몽마르트의 스튜디오에서였습니다.\n'정원의 여인들' 작품 속에 등장하는 세 여인은 모두 카미유가 모델이었답니다.\n이 때 카미유는 이미 임신을 하고 있었지만, 모네 부모님은 결혼을 허락하지 않고 경제적 지원마저 끊었답니다.\n부양가족이 생겼지만 그림은 팔리지 않고, 집세는 엄청 밀려있고 . . . 보불전쟁이 터지자 징집을 피하기 위해 서둘러 결혼식을 올리게 되죠.\n다행히 그림은 팔리기 시작했고, 아르장퇴유에 집도 마련했습니다.\n'파라솔을 쓴 카미유'를 그린 곳도, 모네가 행복한 시절을 보낸 아르장퇴유의 들판이었죠.\n하지만 카미유는 서른두살의 나이로 생을 마감하고 말았답니다.\n죽은 아내를 하늘로 보내고 싶지 않았던 모네는, 눈물을 흘리며 그녀의 마지막 순간마저 캔버스에 담았습니다. 그리고 그림에다 검은색 하트를 달았습니다."],
    ["2025-09-28", "John Collier (1850~1934)", "영국 화가 '존 콜리어'는 그 당시 가장 유명한 초상화 화가였습니다.\n그의 대표작은, 남편인 영주의 높은 세금에 알몸으로 항의하는 '레이디 고디바 Lady Godiva'. 초콜렛 브랜드로 유명한, 바로 그 고디바 부인입니다.\n11세기 영국의 코벤트리 지방에서 전해 내려오는 '고디바 부인'의 이야기처럼, '존 콜리어'는 신화나 문학작품, 전설 속에 나오는 인물들을 많이 그렸습니다.\n그리고, 그의 작품 속 주인공들은 고디바 부인처럼 시대에 맞서 싸우는 당당한 여성들이 많죠.\n화가 '존 콜리어'는 진화론을 적극 옹호한 생물학자 '토머스 헉슬리'의 큰 딸과 결혼했으나 첫아이 낳고 부인이 죽자, 둘째 딸과 다시 결혼했답니다. "],
    ["2025-09-29", "허계 (1944~ )", "'소나무 작가 - 허계'의 작품에는 역동성과 생동감이 살아있습니다.\n그녀가 그린 소나무에는 '수직과 사선'이 강조되고, 연꽃에는 '수평과 곡선'이 조형미를 이루고 있습니다.\n초기에 물고기나 꽃 등 정물을 그리던 허계 작가는, 남편과의 80일 세계여행을 다녀온 후, 한국적인 소재로 소나무를 선택하였답니다.\n아크릴 재료를 사용하여 작가의 독특한 필법으로 묘사된 소나무에서 율동미와 생명력이 느껴집니다."],
    ["2025-09-30", "Fred Ingrams (1964~ )", "영국의 동쪽 바닷가 마을, 노퍽 Norfolk에 살고 있는 '프레드 잉그램스'가 그리는 중요한 풍경은, '습지(Fens)'입니다.\n한때는 농장의 노동자들이 북적거렸던 곳이지만 농업이 기계화되면서 이제는 모두가 떠나고, 버려진 곳이 되었죠.\n하지만 끝없이 펼쳐지는 지평선과 기나긴 수로와 제방, 갈대와 창고 그리고 하늘의 먹구름은 화가에게 훌륭한 영감을 주고 있답니다.\n강렬한 색상의 물감과 두터운 붓을 사용해서 묘사하는 습지 풍경은 '프레드 잉그램스'의 트레이드 마크가 되었습니다.\n미술학교를 다닐 때, 유화를 거부하고 아크릴 물감만을 고집하는 바람에 퇴학 당하기까지 했는데, 그는 지금도 색상이 강렬하면서 선명하고 빨리 마르는 아크릴 물감으로 그림을 그리고 있습니다.\n그의 작품에는 멀리서 들리는 트랙터 소리와 물떼새의 울음소리, 바람소리가 편안하게 담겨 있답니다."],
    ["2025-10-01", "Louis Marie Schryver (1862~1942)", "프랑스 화가 '쉬르베'는 열세살 때 이미 살롱전에 정물화를 출품해 관심을 끌었습니다.\n그가 주로 표현하는 소재는 파리의 거리 풍경과 꽃 파는 사람들, 그리고 우아한 파리지엔느와 파리지앵들.\n리얼리즘의 빛으로 가득찬 그의 작품에서 '벨 에포크 (Belle Epoque) 시대'의 떠들썩하고 자유로운 파리의 일상이 펼쳐지고 있습니다.\n그림에서 보듯이 당시는 마차와 자동차가 공존하는 시대이니만큼 '쉬르베'도 변화무쌍한 파리 예술계를 겪었습니다.\n하지만 그는 꽃이 있는 파리 거리와 초상화를 그리는 일 외에는 큰 변화 없이 자신의 예술세계만을 지켰답니다."],
    ["2025-10-02", "이대원 (1921~2005)", "그림에 재능은 있었지만 경복고 전체 1,2등의 수재를, 아버지는 화가가 되도록 내버려두지 않았답니다.\n결국 서울대(경성제대) 법대에 입학했으나, 학도병으로 끌려가 히로시마로 갔죠. 다행히 원폭은 피했습니다.\n한국전쟁까지 겪으며 트라우마에 시달리다가 전쟁이 끝난 한참 후에야 다시 붓을 잡았답니다.\n파주의 넓은 농장을 일구면서 자연의 에너지를 캔버스에다 담았습니다. 특히 많이 그린 소재는 '농원'과 아버지가 심었던 '사과나무'.\n'화단의 신사 - 이대원'은, 황홀한 자연의 아름다움을 그렇게 평생 그렸답니다.\n법대 출신으로 정규 미술교육을 받지는 않았으나, 그는 홍익대 교수와 총장직까지 역임하며, 한국 미술계를 위해 힘썼습니다.\n화려한 색깔의 물감들이 강한 빗줄기처럼 쏟아져내리기도 하고, 때론 봄날 아지랑이처럼 솟아오르기도 하는, 이대원 화가의 작품에서는 '빛의 축제'가 느껴집니다."],
    ["2025-10-03", "샤갈과 벨라", "벨라루스의 시골마을 비쳅스크에서 청어 도매상인의 아들로 태어난 '샤갈 (1887~1985)'은, 20대 초반 고향마을에서 14살 짜리 소녀 '벨라 (1895~1944)'를 처음 만났습니다.\n첫눈에 사랑에 빠져, 부모의 반대를 무릅쓰고 1915년에 결혼을 하죠.\n결혼식을 열흘 앞둔 생일날, 샤갈이 벨라의 뒤에서 날아와 입 맞추는 걸작을 완성하였습니다.\n감격한 벨라는 작품 제목을 '생일'이라 지었습니다.\n결혼 후 샤갈은 많은 작품 속에다 벨라와 딸 이다와의 사랑을 담았습니다.\n특히 동화처럼 하늘을 두둥실 떠다니는 연인의 모습으로 황홀한 감정을 표현하였습니다.\n파리로 이사한 후에는 '장 콕토' 시에서 제목을 따와 '에펠탑의 신랑신부'라는 작품도 그렸답니다.\n1944년 아내 벨라가 갑자기 병으로 죽자 한동안 그림을 못 그리다가, 딸의 응원에 힘을 얻어, 고향 마을에서의 벨라와의 추억과 결혼식의 기억을 다시 그리기도 했답니다."],
    ["2025-10-04", "Christoph Niemann (1970~ )", "베를린에 살고있는 '크리스토프 니만'은 일러스트레이터이며, 그래픽 디자이너입니다.\n그는 주변의 흔한 사물들을 활용하여 '기발'한 그림을 만들어내죠.\n주로 잉크로 그리는데, 잉크병은 카메라가 되기도 하고, 빨간 연필은 메가폰이 되기도 한답니다.\n반짝이는 아이디어로 애니메이션도 제작하는 그는, 여름과 겨울이 시작되는 날 - 하지와 동지를 기념하여 구글 두들(로고)도 만든 아티스트입니다."],
    ["2025-10-05", "'클림트'의 인물화", "금세공사의 아들 '클림트 Klimt (1862~1918)'는 젊은 시절 사실적 회화에 무척 뛰어났습니다., \n하지만 그림 스타일이 점점 장식적 스타일로 바뀌며 비난과 명성을 함께 얻었답니다.\n30살 무렵에 그린 인물화 '헬렌'은 클림트 남동생의 딸입니다.\n클림트의 조카 헬렌은 클림트의 연인 '에밀리 플뢰게'의 조카이기도 하죠. 플뢰게의 언니가 클림트의 남동생과 결혼했으니까요.\n다시말해, 29살의 클림트가 17살 먹은 사돈댁 처녀와 사랑에 빠져 평생을 사랑과 우정으로 함께 지냈죠.\n죽을 때까지 독신으로 살았던 클림트지만 그의 곁에는 항상 여자들이 많았습니다.\n유부녀 후원자인 '아델레 블로흐 바우어'와도 특별한 친분을 가지고 있었답니다.\n가장 비싼 초상화였던 이 금빛여인은, 복잡한 길을 거쳐 지금은 미국의 박물관에 가있죠.\n이 작품에 관한 얘기는 영화 '우먼인골드'로도 만들어졌답니다."],
    ["2025-10-06", "달과 화가", "한가위를 맞아 달을 그린 화가들의 작품을 보내드립니다.\n김환기 화백은 나무와 함께 어울려있는 달을 그렸으며, \n이중섭은 가족에 대한 그리움을 '달과 까마귀'로 표현했답니다.\n고흐는 사이프러스 나무에 걸려있는 초승달을, 르네 마그리트는 초현실적 초승달 세 개를 화면에 담았습니다.\n루소는 환상적인 달을,\n미켈란젤로는 달의 창조를,\n신윤복은 달빛 밀회를,\n'신라면'의 미로는 달보고 짖는 개를 그렸습니다.\n사랑과 전설이 담겨있는 화가들의 달빛 이야기를 추석 특집으로 감상하세요."],
    ["2025-10-07", "Konstantinos Maleas (1879~1928)", "그리스의 후기 인상파 화가 '콘스탄티노스 말레아스'는 처음에 건축을 공부하러 파리에 갔습니다.\n그곳에서 화가들과 교류하고, 인상주의와 야수파의 예술운동에 많은 영향을 받아 그림을 시작했죠.\n그리스의 신화가 담긴 많은 고대 유적들과 산토리니, 낙소스 섬 등의 풍경을 많이 그렸습니다.\n그리고 이집트를 여행하며 나일강과 스핑크스 등의 풍경도 캔버스에다 담았습니다.\n그의 작품은 커다란 붓질과 밝은 색상이 특징입니다."],
    ["2025-10-08", "Eva Armisen (1969~ )", "스페인의 '에바 알머슨'은 둥그스름한 얼굴에 파마머리 여성 캐릭터를 주인공으로 하여, 가족과 나들이 음식 등 일상의 여러 순간들을 정겹게 묘사합니다.\n수수하고 담백한 그림 속 주인공은 삶의 즐거움을 깨닫게 해주며, 삶에서 사람간의 관계가 얼마나 중요한지 인식사게끔 만들어 줍니다.\n몇 년 전에는 제주 해녀를 주제로 한 그림을 제작하였고, 그 그림은 해녀 다큐멘터리 영화에 사용되었으며, 책으로도 출간되었답니다.\n에바 알머슨은 순수미술과 상업미술을 넘나들며, 일반 대중들에게까지 두루 사랑받는 화가입니다."],
    ["2025-10-09", "Marie Laurencin (1883~1956)", "20세기가 시작되던 파리의 '벨 에포크' 시절, 화가 '마리 로랑생'은 피카소의 스튜디오이자 예술가들의 아지트였던 '세탁선 (洗濯船 Bateau-lavoir)'에서 시인 '기욤 아폴리네르'를 만납니다.\n5년간 연애하는 동안, 그녀의 작품은 갈색에서 벗어나 분홍과 보라 파랑 회색 등이 어우러진 파스텔 색조로 변하게 되죠.\n그러나 루브르의 '모나리자' 도난사건에 아폴리네르가 의심을 받자, 그녀는 이별을 통보합니다.\n떠난 그녀를 그리워하는 시인은 '미라보 다리' 시를 쓴답니다.\n'미라보 다리 아래 \n센 강이 흐르고 \n우리 사랑도 흐르는데 ...'\n그녀는 독일군 장교와의 사랑없는 결혼, 망명, 이혼의 힘든 시기를 지내다가 전쟁이 끝난 후에 파리로 돌아옵니다.\n'아폴리네르'를 다시 찾았으나 그는 이미 스페인독감으로 세상을 떠난 후였죠.\n마지막 그림은 '루소'가 그린 '로랑생과 아폴리네르' 입니다."],
    ["2025-10-10", "Goya (1746~1828)", "스페인의 궁정화가인 '프란시스코 고야'는 \n'옷 벗은 & 옷 입은 마야' 그림으로 잘 알려져 있죠.\n작품 속 주인공은 과연 누구였을까요? 여러가지 설이 있으나, 정치판의 실세였던 고도이 총리의 애인이라는게 유력합니다.\n외설스럽다는 이유로 종교재판까지 받았으나, 총리의 빽으로 '그림에 옷을 입히라'는 가벼운 판결만 받았죠.\n그럼에도 불구하고 고야는 옷입은 마야를 하나 더 그려 눈속임했답니다.\n고야의 마음을 사로잡았던 뮤즈는 '알바공작부인'. 고야는 '화이트 & 블랙' 세트로 그녀를 그렸습니다.\n프랑스 군대의 학살을 그린 '1808년 5월3일'은 피카소에게도 영향을 주어, '한국에서의 학살' 그림이 그려졌죠.\n나이든 고야는 어둡고 섬뜩한 작품을 그렸는데, 수렁에 빠져 고개만 내밀고 있는 불쌍한 '개'도 말년의 '블랙 페인팅' 중 하나입니다.\n하지만 젊은 시절 고야는, 밝은 색감과 어린이 그림도 많이 그렸답니다."],
    ["2025-10-11", "Wassily Kandinsky (1866~1944)", "모스크바대학에서 법률과 경제을 공부한 '칸딘스키'는, 서른살 때 독일로 가서 화가의 길을 가기 시작했습니다.\n바이에른의 작은 마을 무르나우(Murnau)에서 '가브리엔 뮌터'와 함께 살던 시절에는 화려한 색상의 풍경화를 그리기도 했죠.\n결혼행진곡으로 유명한 바그너의 오페라 '로엔그린'을 본 후 깊은 영감을 받아, 음악을 그림으로 표현하기 시작했습니다.\n음의 높낮이라든지, 악기마다의 다른 음색을 색채로 나타냈죠.\n특히 쇤베르그의 음악을 듣고 그린 그림은 그의 대표적인 작품입니다.\n'음악은 최고의 스승'이라고 말한 추상화가 '칸딘스키'는, 점과 선, 면, 색으로 역동적인 멜로디를 그려낸 화가입니다.\n그리고 색에 관한 예민한 감각을 살려, 색채의 에너지를 강하게 묘사했답니다."],
    ["2025-10-12", "Bernhard Gutmann (1869~1936)", "함부르크에서 상인의 아들로 태어난 '베른하르트 구트만'은, 융통성 없는 예술학교 교육 시스템에 싫증을 느껴, 20대 초반 미국으로 이주했습니다.\n초기엔 어두운 색감의 그림을 그리다가, 나중엔 인상주의의 밝고 활기찬 색감과 붓 터치가 살아납니다.\n특히 신비롭게 느껴지는 그의 푸른색은 무척 매력적이죠.\n정물과 가족들의 모습들을 많이 그렸으며, 미국 미술사에서도 중요하게 인식되는 화가입니다."],
    ["2025-10-13", "Amedeo Bocchi (1883~1976)", "이탈리아 파르마 출신의 화가 '아메데오'는 어릴적부터 그림에 탁월한 재능을 보여, 더넓은 세상 로마에 오게되었습니다.\n그곳에서 아내를 만나 결혼했고 외동딸 '비앙카'도 태어났지만 이듬해 아내가 세상을 떠나버렸죠.\n모델과 재혼했지만 그녀 역시 몇 년만에 사망하고, 두 아내를 잃어버린 애틋한 마음에 작가는 비앙카를 모델로 많은 작품을 그렸답니다.\n하지만 비앙카마저 27살의 나이로 세상을 떠났습니다."],
    ["2025-10-14", "Arkhip Kuindzhi (1841~1910)", "우크라이나의 마리우폴에서 태어난 '아르힙 쿠인지'는 제대로 미술교육을 받지 못했지만, 독특한 빛의 효과를 잘 살려 성공한 작가입니다.\n특히 '드네프르 강의 달빛'은 전시장의 어두운 방에서 측면 조명만 비추어 환상적 효과를 얻었답니다.\n \n하지만 그의 작품들은 시간이 지나면서, 빛과 공기의 영향으로 물감이 분해되고 퇴색해버렸죠.\n이후, 그는 새로운 물감을 찾았고 창작활동에 더욱 몰입했습니다.\n유럽에서 가장 높은 산 '엘브루스'의 풍경을 비롯하여, 아침과 석양 등 시간대마다 달라지는 빛의 효과를 잘 표현했습니다.\n아름다운 색조는 부드러운 윤곽선들과 조화를 이루어, 평온한 분위기를 만들어냅니다.\n생애의 마지막에, 그는 전재산을 기부하여 젊은 예술가들을 지원했고, 마리우폴에 '쿠인지미술관'도 만들었답니다.\n하지만 최근 러시아와의 전쟁으로 미술관은 파괴되고, 작품은 약탈 당했다는군요."],
    ["2025-10-15", "August Macke (1887~1914)", "독일의 표현주의 화가 '아우구스트 마케'는 맑고 순수한 색채가 돋보이는 서정적인 작품을 선보였습니다.\n주로 일상생활의 정경을 주제로 삼았는데, 모자가게를 구경하는 숙녀, 공원을 거니는 연인들, 뛰어노는 아이들이 그의 그림 속 단골손님이죠.\n평범한 정경이지만 매혹적이고 이국적인 느낌으로 다가오는 것은 강렬하면서도 밝은 색채 때문입니다.\n27살 때에 동료 화가 '파울 클레' 등과 함께 튀니지 여행을 가서 그린 수채화 작품들에서는, 투명한 색채로 시적인 감성을 표현하기도 했습니다.\n튀니지 여행을 다녀온 '마케'는 곧바로 군에 징집되었으며, 27세의 젊은 나이에 전선에서 생을 마감하고 말았습니다."],
    ["2025-10-16", "Mark Rothko (1903~1970)", "라트비아(구 소련)에서 태어난 '마크 로스코'는, 소련의 공포정치를 피해 열 살 때 미국 이민했습니다.\n월반X월반, 예일대 장학생, 하지만 이민자 2세에게 장학금이 중단되자, 과감히 자퇴하고 미술을 시작하죠.\n거대한 화폭에다 그가 그린 색색의 사각형들은, 무척 단순해보이지만 미묘한 감정을 불러 일으킵니다.\n그는 초벌작업으로 15~20회 바탕색 작업을 먼저 하고, 마음에 들어야 비로소 사각형을 어떻게 만들지 결정했다고 하네요.\n이렇게 그린 마크 로스코의 사각형은 수백억원에 거래되었고, '복잡한 사고의 단순한 표현'에 매료된 스티브 잡스의 최애 작품이 되기도 했죠.\n마크 로스코는 처음부터 '사각형의 색깔 덩어리'를 그린 것은 아닙니다.\n30대 무렵 초창기에는 누드를 그리기도 했으며, 도시의 고독과 고립성을 담은 '지하철 시리즈'도 그렸답니다."],
    ["2025-10-17", "Natalia Goncharova (1881~1962)", "러시아 아방가르드의 첫 여전사, '나탈리아 곤차로바'는 삶과 예술이 모두 파격적이었습니다.\n낡고 오랜 관습의 틀에서 자유로워지기 위해 혁신을 추구하며 아방가르드 운동의 최전선에 섰습니다.\n민중의 소박한 삶이 담긴 러시아 민속예술의 원시성에서 예술적 영감을 얻었으며, 야수파와 입체파의 영향을 받았습니다.\n특히 무대 디자인으로도 국제적 명성을 얻었는데, 디아길레프가 만든 파리의 발레단 Ballet Russe에서 세트와 의상 디자인을 했습니다.\n림스키코르사코프의 '황금수탉', 스트라빈스키의 '불새'에서도 알록달록한 민속스타일의 의상과 무대 디자인으로 큰 성공을 거두었습니다.\n시인 푸쉬킨의 증손녀이기도 한 그녀의 창조적 에너지는 타고난 듯하네요."],
    ["2025-10-18", "이쾌대 (1913~1965)", "이쾌대는 한국 역사상 가장 비극적인 시대인 일제강점기와 6.25전쟁기에 활동하면서, 당시 시대적 주제와 정서를 담아낸 예술가입니다.\n전통 복식을 소재로 하거나 동양화의 색채와 선의 특징을 살리는 등 독자적 화법과 향토색을 통한 민족의 정체성을 밝히는 데 많은 관심을 두었죠.\n인물화에 관심이 많았던 그는 아내를 모델로 한 그림을 많이 그렸답니다.\n그의 아내 유갑봉은 이쾌대에게 예술적 영감을 불어 넣는 뮤즈같은 존재였답니다.\n아내의 초상화에서 시작된 이쾌대의 여성인물화는 차츰 조선의 전통적인 여성상으로 변화하였죠.\n이후 이쾌대의 예술에서, 여성은 자신이 처한 운명을 극복해 나아가는 강인한 민족의 모습을 나타내면서 각별한 의미를 지니게 됩니다.\n한국전쟁 때에 인민의용군으로 참전했다가 포로가 되어 거제수용소에서 휴전을 맞았고, 이후 포로 교환때 북한으로 넘어가 활동하였습니다."],
    ["2025-10-19", "Pan Yuliang (1895~1977)", "중국의 '판위량 潘玉良'은 비천한 창기에서 세계적 화가로 탈바꿈해 불꽃처럼 살았던 여류 화가입니다.\n어려서 부모를 잃고 외삼촌 손에서 자라다가 놀음 빚에 기방의 창기로 팔려갔죠.\n그곳에서 만난 세관 간부는 그녀를 첩으로 받아들인 후, 문학과 예술을 공부시켜줍니다.\n상하이미술학교에서 누드를 그리며, 그녀는 사회적 속박에 대한 반감을 표현했습니다. 그리고 파리와 로마로 유학도 다녀왔습니다.\n귀국 후 모교의 교수가 되고 중국에서 손꼽히는 서양화가가 되지만, 주변에선 그녀의 과거를 들먹이며 손가락질하죠.\n공산당의 실세였던 남편마저 위기에 빠지자, 그녀는 파리로 돌아가 화혼(畵魂)을 불사르고, 그곳에서 생을 마친답니다.\n계급적 압박과 잔인한 운명에 순응하지 않고, 화폭에서 자신을 찾은 그녀의 드라마틱한 삶은 소설로도 쓰여졌고, 공리 주연의 영화 '화혼(畵魂)' 으로 만들어졌답니다."],
    ["2025-10-20", "Emile Bernard (1868~1941)", "프랑스의 '에밀 베르나르'. 그림에 표현력이 지나치게 강하다는 이유로 그는 미술학교에서 정학을 당했습니다.\n그래서 브르타뉴까지 걸어서 여행을 했고, 이 때 접했던 브르타뉴의 전통과 문화에 커다란 예술적 영감을 받았답니다.\n18살 무렵에 고갱도 만나고, 고흐도 만나서 서로 가깝게 지냈죠.\n고갱과는 스무살, 고흐와는 열다섯살 아래였지만, 오히려 고흐가 베르나르의 그림을 보고 따라 그릴 정도로, 어린 청년은 선배들에게 영향을 주었습니다.\n당시 베르나르는 스텐드글라스처럼 검정색 윤곽선을 강조하는 기법을 많이 썼는데, 이러한 표현은 나중에 고갱의 주특기가 되어버렸죠.\n이처럼 천재성을 가진 '베르나르'는 여동생 마들렌이 죽자, 붓을 아예 놓고 파리에서 사라져 버립니다. 이집트에서 살면서 겨우 남긴 그림은 '해시시(대마초)'.\n10년만에 돌아온 베르나르는, 붓 대신 펜을 잡고 평론같은 글만 썼답니다."],
    ["2025-10-21", "르누아르와 알린", "프랑스 화가 '르누아르 (1841~1919)'에게는 세 명의 뮤즈가 있었습니다.\n25살에 만난 '리스 트레호', 그 후에 만난 '수잔 발라동'.\n그리고, 나이 마흔 무렵에 만난 여인이 몽마르트 양장점의 재봉사, '알린 샤리고 Aline Charigot (1859~1915)'입니다.\n18살이나 어린 '알린'을 만나고부터 르누아르의 그림은 윤곽선이 뚜렷해지고, 붓질도 부드러워졌답니다.\n그녀는 르누아르가 그림에 집중할 수 있도록 팔레트도 항상 깨끗하게 정돈하고, 말년에 르누아르의 손에다 붓을 붕대로 감아 매어주던 일도 알린의 몫이었습니다.\n두 아들이 전장에서 부상 당했다는 소식을 듣고는 혼자서 전선을 찾아가기도 하고, 둘째 아들의 다리를 절단해야 한다는 군의관을 극구 말리고, 지극히 간병하여 다리를 구한 것도 ‘알린’이었습니다.\n르누아르가 ‘알린’을 모델로 그린 작품들에서 그녀의 삶을 조금이나마 엿볼 수 있답니다."],
    ["2025-10-22", "이인성 (1912~1950)", "'한국의 고갱'이라 불린 '이인성'은, 대구가 낳은 천재 화가였습니다.\n수창초등학교 5학년 때, 교회를 그리다가 한 화가의 눈에 띄어, 졸업 후 어린 나이였지만 인쇄소에서 일하며 공부하고 그림도 그릴 수 있었답니다.\n덕분에 스무살도 되기 전, 조선미술전람회에서 대선배 나혜석과 함께 특선을 수상했죠.\n그리고 도쿄까지 진출해 일본인 화가들을 모두 제치며 급성장했습니다.\n이런 이인성도 불합리한 통제에는 엄청난 저항심을 가지고 있었습니다. 특히 술만 마시면 일본 순사에게 시비를 걸곤했답니다.\n1950년 전쟁통의 어느날, 잔뜩 술에 취한 38살의 이인성은 경찰과의 시비 끝에 머리에 총을 맞았죠. 어이없는 죽음이었습니다.\n70여년이 지난 오늘날, 대구 산격동에는 아파트 담장에 이인성의 벽화가 그려진, '사과나무 거리'가 있답니다. "],
    ["2025-10-23", "Pierre Bonnard (1867~1947)", "인상주의 마지막 화가라고 하는 '피에르 보나르'는, 자신만의 생생한 색채 감각을 보여준 작가입니다.\n정원이나 욕실 등의 공간을 풍부하고 세련된 색으로 수놓았죠.\n특히 그의 아내가 사람들을 기피하고, 매일 목욕을 해야하는 건강 질환을 앓고 있어서, 화가는 공기 좋은 전원으로 이사해 욕조가 있는 누드를 많이 그렸습니다.\n아픈 연인과 고립된 삶 때문에 우울한 분위기가 예상되었지만, 화가는 오히려 이런 불안정한 환경을 화려한 색채로 승화시켰답니다.\n그가 남긴 300여 점의 누드화는 아내에게 보낸 러브레터였습니다."],
    ["2025-10-24", "Kawase Hasui (1883~1957)", "유럽 미술계에 큰 영향을 주었던 일본의 목판화 '우키요에(浮世繪)'는, 20세기에 사진과 인쇄술이 발전하면서 쇠퇴하기 시작했습니다.\n이즈음 목판화의 르네상스를 꿈꾸며 '신판화(新版画)' 장르가 생겨나고 또다시 붐이 일기 시작했죠.\n여정시인 '가와세 하스이 (川瀬 巴水)'는 이 당시 일본 전역을 여행하며, 600점이 넘는 풍경 판화를 제작한 예술가입니다.\n1939년에는 한국을 두루두루 여행하며 '조선팔경' 시리즈를 완성했답니다.\n그리고 이듬해에 다시 방문하여 '속 조선팔경'도 제작했죠.\n경복궁, 경주, 수원 화성, 금강산, 평양 등 한국의 명소를 화려한 색감과 세련된 선으로 표현했습니다."],
    ["2025-10-25", "Stefan Draschan (1979~ )", "베를린에서 활동하는 오스트리아의 사진작가 '스테판 드라샨'은 미술관에서 작품을 감상하는 관람객의 모습을 기발하게 포착한답니다.\n전시된 작품의 이미지와 매칭되는 요소는 관람객의 옷이라는지 헤어스타일 등.\n캔버스 안에 있는 작품과 캔버스 앞의 관람객이 딱 맞아 떨어지는 찰나를 카메라로 포착하죠.\n이러한 매칭은 결코 연출이 아니고, 오랜 기다림과 관찰 끝에 얻어진 재미난 발견이랍니다.\n그는 가장 자연스러운 모습을 포착하기 위해 하루 종일 미술관에서 관람객을 관찰하고, 눈치채지 못하게 따라다니기도 하죠.\n10년째 이러한 매칭의 사진을 찍고 있는 그는, 미술 작품을 더욱 더 재미있게 즐길 수 있게 만들어주는 '가이드'이자 '큐레이터'입니다. "],
    ["2025-10-26", "횡단보도 아트", "세상에서 가장 유명한 횡단보도는 영국 런던에 있는 '애비로드 Abbey Road'입니다.\n비틀즈가 앨범 표지 사진을 찍은, 스튜디오 앞의 이 횡단보도는 지금도 많은 관광객들이 이 곳에서 비슷한 포즈로 사진을 찍죠.\n하얀 선이 나란히 그어진 단순한 횡단보도를, 미술가들은 있는 그대로 두지 않는답니다.\n대구의 어는 고등학교에서는 학생들이 직접 페인트칠을 했습니다.\n지퍼가 채워지는 횡단보도가 있기도 하고, 문자가 적힌 횡단보도, 바코드 횡단보도, 피아노 건반 모양, 포크와 나이프, 머리빗 등 다양하고 창의적인 디자인의 횡단보도를 건너보세요."],
    ["2025-10-27", "Emile Claus (1849~1924)", "벨기에의 시골 마을에서 13남매 중 12번째 아이로 태어난 '에밀 클라우스'의 아버지는, 아들을 제빵사로 키우려고 프랑스 유학도 보냈지만 아들은 결국 화가가 되었습니다.\n초기에는 사실적인 풍경과 초상화를 그리다가 모네의 영향을 받아 빛에 따라 변해가는 이미지에 집중하게 되었죠.\n'에밀 클라우스'는 자신이 평생 살았던 Lys강 주변의 목가적인 시골 풍경을 많이 그렸답니다.\n1차세계대전 때는 전쟁을 피해 런던에서 피난생활을 하면서, 모네 작품 '템즈강에 대한 빛의 반사' 스타일로 오마쥬 작품을 여러점 그리기도 했습니다."],
    ["2025-10-28", "Winslow Homer (1836–1910)", "바다를 닮은 화가, '윈슬로 호머'는 독학으로 자신의 화풍을 완성한 미국의 사실주의 화가입니다.\n남북전쟁 당시 종군화가로 활동하몄고, 이후 평생을 바다를 벗삼아 그림 그렸습니다.\n그의 그림은 단순히 바다의 표정을 그린 것이 아니라, 바다와 함께 사는 삶의 숭고함과 자연의 위대함이 담겨 있답니다.\n상어 떼가 둘러싼 배 위에서 홀로 맞서는 한 남자는 절망에 빠진 듯하지만 동시에 삶을 포기하지 않는 강인한 의지를 보여주고 있습니다.\n그는 유화뿐 아니라 수채화에도 뛰어난 실력을 보여주었는데, 맑고 투명한 색감에서 자연스러운 생동감이 느껴집니다. "],
    ["2025-10-29", "Jan Sluijters (1881~1957)", "네덜란드 현대미술의 선구자, '얀 슬뤼터스'는 후기 인상파와 야수파, 표현주의 등 다양한 스타일을 선보인 작가입니다.\n23살 때 고전적인 스타일의 그림으로 큰 상을 받고 로마에서 4년간 공부할 기회를 얻었고, 그 덕분에 이탈리아를 거쳐 파리에서 1년간 머물렀죠.​\n그곳에서 그는 아방가르드 미술에 푹 빠졌고, 특히 빛과 색채의 표현에 완전 매료되었습니다.\n파리의 캬바레에서 춤추는 사람들을 역동적으로 표현하기도 했죠. 하지만 이 작품은 그에게 약이 되기도 했고, 독이 되기도 했답니다.\n비평가들은 그의 작품을 비난하고, 장학금 지원도 취소시켰버렸죠. 후회하며 암스테르담에 돌아왔는데, 오히려 그는 이미 네덜란드 모더니즘의 선구자가 되어있었답니다.\n고흐의 작품에 영감을 받아 '10월의 태양...'과 '달빛'을 그리기도 했으며, 정물화와 누드, 인물화도 많이 그렸습니다."],
    ["2025-10-30", "Eric Henningsen (1855~1930)", "덴마크 화가 '에릭 헤닝센'의 그림은 아름다운 장식이나 낭만적 감정이 거의 없이, 이웃들의 삶의 한 단면을 기록한 다큐멘터리 사진에 가깝습니다.\n힘든 일을 하는 군인과 소방수, 그리고 여성과 어린이, 노인과 같은 인물들의 평범한 생활을 많이 묘사했답니다.\n그림을 통해 소외된 이웃들에 대한 동정을 불러일으키고, 인도주의적인 이상을 담아 사회적 주제를 강조했죠.\n그가 그린 '목마른 사내 Thirsty Man'라는 제목의 작품은, 덴마크를 대표하는 투보그 Tuborg 맥주의 광고 포스터로 쓰이기도 했답니다."],
    ["2025-10-31", "Paula Modersohn-Becker (1876~1907)", "드레스덴에서 태어난 '파울라 모더존-베커'는 독일의 표현주의 미술을 이끈 주인공입니다.\n세잔과 고갱의 느낌이 드는 후기 인상주의 화가인데, 자화상을 많이 그렸으며, 특히 최초로 누드 자화상을 그린 여성화가입니다.\n강렬한 색채 표현과 뛰어난 감수성, 그리고 모델의 본질을 포착하는 능력이 남다르죠.\n미술에만 몰두하려고 화가와 결혼했으나, 성향이 다르고 안락한 생활이 오히려 자신을 무기력하게 만든다고 여겨 파리로 떠났습니다.\n파리에서 찾아간 곳은 시인 릴케와 결혼한, 절친 클라라의 집.\n파리의 루브르에서 원시 조각품과 옛 거장들의 작품을 보면서 '최대한의 단순함에서 위대함이 나온다'는 사실을 깨닫게 되었답니다.\n자신이 임신한 모습을 상상하며 자화상을 그렸고, 남편과 다시 만나 그림처럼 임신도 했죠.\n그리고 딸도 낳았지만, 출산한지 18일만에 그녀는 세상을 떠나고 말았습니다."],
    ["2025-11-01", "'센 강'에 간 모네와 고흐", "프랑스의 '센강 (River Seine, 세느강)'은 파리를 가로 질러 구불구불 흐르는 긴 강입니다.\n19세기 인상주의 화가들은 이젤과 튜브물감을 들고 야외로 나가 자연의 빛을 캔버스에 담았는데, 파리에서 활동하던 그들에게 '센강'은 무척 좋은 소재였죠.\n모네는, '인상-일출'과 닮은 '센 강의 일몰' 등을 그렸답니다.\n네덜란드에서 어두운 색채에 빠져있던 고흐도, 파리에 오자마자 도시의 건물 지붕을 비롯하여 센강 풍경을 여러 점 남겼습니다.\n넓게 펼쳐진 강물과 하늘, 계절 따라 변하는 풍경을 담으려고 마네, 고갱, 카유보트, 피사로, 시냐크 등 대부분의 인상주의 화가들이 센강 주변의 멋진 포인트에서 각자의 이젤을 펼쳤죠.\n세잔은 파리가 가까운 Bercy에서 개발중인 센강을, 르누아르는 뱃놀이를 즐기는 사람들을, 쇠라는 그랑드 자트 섬에서 일요일 오후를 즐기는 사람들을 그렸답니다."],
    ["2025-11-02", "까치와 호랑이", "세계적 흥행 열풍을 일으킨 애니메이션 '케이팝 데몬 헌터스'에는 호랑이 캐릭터 '더피'와 까치 캐릭터 '서씨'가 등장합니다.\n이들 덕분에 국립중앙박물관에서는 까치와 호랑이 배지 기념품, 이른바 '국중박 뮷즈'의 대매진 사태가 일어나기도 했죠.\n우리나라 민화에서 까치와 호랑이가 함께 등장하는 '호작도 (虎鵲圖)'는 16세기 말이 처음이었습니다.\n이후 수백년 동안 까치와 호랑이는 팝아트처럼 사회 풍자와 해학을 담으며 민중문화 속에 자리 잡았답니다.\n소나무 위의 영리한 까치는 재치를 부려 아래에 있는 맹한 호랑이를 골탕먹이죠. 탐관오리나 양반의 행실을 꼬집는 풍자가 담겨 있습니다.\n시대가 지나면서 까치와 호랑이는 다양한 캐릭터로 작품 속에 등장한답니다.\n88서울올림픽 포스터에서는 동양의 신비로운 캐릭터로, '케이팝 데몬 헌터스'에서는 소식을 전해주는 역할을 하며 용맹함과 지혜의 팀워크를 보여주고 있답니다."],
    ["2025-11-03", "Jessi Willcox Smith (1863~1935)", "19세기말~20세기초는, 컬러인쇄가 발달하면서 일러스트레이션의 황금기라 불리던 시절이었습니다.\n당시 미국에서 최고의 삽화가로 손꼽히던 '제시 스미스'는 많은 잡지 커버를 장식했습니다.\n미혼이었지만 어린이와 여성, 엄마와 딸 등 가족을 많이 그렸으며, 그녀의 작품들은 순수하고 따스하며 행복을 전해주는 매력이 있지요.\n그녀는 그림을 통해서 여성의 교육과 사회활동 참여 확대에도 많은 기여를 했답니다.\n빈티지한 일러스트 작품들을 보고 있으면, 세월을 뛰어넘는 아름다움, 추억과 가치를 마주하게 되네요."],
    ["2025-11-04", "John Atkinson Grimshaw (1836~1893)", "150년 전 도시의 밤 풍경을 즐겨 그렸던 '존 앳킨슨 그림쇼'는, 영국 빅토리아 시대의 사실주의 화가입니다.\n'달빛 화가'라 불릴 정도로 밤과 달빛의 풍경을 서정적으로 묘사했습니다.\n나뭇가지 사이로 스며드는 희뿌연 달빛, 강물 위에서 흔들리는 달빛, 그리고 젖은 도로에 반사되는 가로등 불빛 . . .\n그의 그림은 언제나 이렇게 빛으로 이야기를 시작합니다.\n축축한 밤 공기의 차가움 속에 도시의 정적이 느껴지지만, 벽돌집의 노란 불빛에서 따뜻함이 기다리고 있네요.\n화가가 묘사한 '11월의 달빛'에서는 안개 낀 도시의 고요함과 달빛의 서정이 몽환적으로 어우러져 있습니다."],
    ["2025-11-05", "Matthew Wong (1984~2019)", "캐나다에서 태어나고 홍콩에서 자란 '매튜 웡'은 독학으로 그림을 배워 그 세대에서 크게 주목받았던 화가였습니다.\n틱증후군과 자폐증, 우울증을 앓으면서도 선명한 색채와 표현력 넘치는 붓놀림으로 자연의 아름다움을 묘사했죠.\n6년 정도의 짧은 창작기간 동안 1000점이 넘는 작품을 남겼는데, 그의 작품에는 여러 스타일이 동시에 존재합니다.\n야요이 쿠사마의 패턴과 색채가 있고, 마티스의 몽환적인 실내, 고흐의 가슴 뭉클한 풍경, 피카소의 콜라주와 초상화 등 그가 영감을 받은 요소들은 매우 다양했습니다.\n남색, 청록색, 하늘색, 그리고 먹물처럼 검은 푸른색이 어우러진 그의 작품 '블루 시리즈'는 고요하면서 매혹적인 분위기를 나타낸 변주곡들입니다.\n신비로운 주제와 선명한 색감, 그리고 다양한 표현기법은, 그에게 치유의 수단이었을지도 모르겠습니다. "],
    ["2025-11-06", "Abdus Shakoor (1947~ )", "방글라데시의 미술가 '압두스 샤쿠르'는 오래된 신화와 민속 전통을 재해석하여 자신의 스타일로 작품을 창작하였습니다.\n짙고 두꺼운 윤곽선이 강렬한 느낌을 주고 있으며, 밝고 대담한 방글라데시의 전통 색상과 패턴을 적절히 활용하고 있습니다.\n그의 작품에는 신화 속 주인공인 여성과 새, 뱀 등이 많이 등장한답니다.\n한글 (훈민정음)을 소재로 만든 작품도 있어서 눈길을 끌고 있는데, 2009년 한국에서의 작품 전시회 때에 만든 작품입니다."],
    ["2025-11-07", "Konstantin Yuon (1875~1958)", "러시아 '콘스탄틴 유온'은 화가이자 극장의 연극 무대 디자이너로 활동했습니다.\n독일과 스위스계 부모님의 지원으로 예술을 접했으며, 유럽 유학 시절 교류를 가졌던 화가들의 영향을 받아 인상주의의 특징도 보여주고 있답니다.\n하지만 '콘스탄틴 유온'의 독자적인 스타일은 정확히 느껴지네요.\n러시아의 의미있는 건축물, 역사적인 장소 등을 화가 '유온'의 감성으로 표현했습니다.\n화사한 색감과 뚜렷한 표현이 편안함을 전해줍니다. 러시아의 겨울 풍경마저도 포근하네요.\n독특한 작품 '새로운 행성 New Planet'은, 1921년 볼쇼이극장의 메인커튼을 위해 그린 그림이죠.\n러시아 10월혁명과 사회주의로 변해가는 소비에트를 표현한 작품입니다."],
    ["2025-11-08", "Andrew Wyeth (1917~2009)", "학교도 다니지 않고 아버지한테서 그림을 배운 '앤드류 와이어스'는, 미국의 자연과 주변 사람들을 그렸습니다.\n황토색과 갈색을 위주로, 황량한 언덕과 바람에 날리는 나무를 많이 그렸습니다.\n을씨년스럽게 커튼이 날리는 작품 '바다에서 불어오는 바람'이 그의 대표작이죠.\n'크리스티나의 세계'는 20세기 미국 미술계에서 가장 잘 알려진 작품입니다.\n걸음에 장애가 있고 연약한 크리스티나가 눈 앞의 집까지 가기에 너무 어려운 상황을 그린 작품입니다. 인간이 가진 생의 굴레를 시적으로 보야주고 있죠.\n일약 국민화가가 된 그는, 크리스티나가 죽고난 후 이웃에 사는 '헬가'를 모델로 15년 동안 247점의 인물화와 누드화를 몰래 그렸습니다.\n'헬가 시리즈'가 공개되기 전까지 아무도 몰랐던 비밀스러운 작업이었답니다.\n헬가 스캔들은 1986년 타임지에 대서특필될 정도로 큰 사건이었습니다."],
    ["2025-11-09", "Wu Guanzhong 吴冠中 (1919~2010)", "중국 양쯔강 근처 마을에서 태어난 '우관중'은 원래 전기공학을 공부했으나 예술을 처음 접한 후 한순간에 빠져버렸습니다.\n국비 장학생으로 파리 유학도 다녀온 후, 중국전통화법에 서양미술의 추상기법을 적용해 중국의 현대미술을 개척하기 시작했죠.\n하지만 1966년 문화혁명이 일어나자 노동계급을 추하게 묘사했다고 낙인찍혀 자신의 작품을 불태워야 했고, 창작활동도 금지 당했습니다.\n나이 오십이 넘어 똥지게를 이젤로 삼아 다시 그림을 그리기 시작했고, 그의 작품도 새로운 평가를 받아 주목받기 시작했죠.\n이 시기의 대표작은 '제비 한쌍'.\n흰 회벽과 까만 지붕 위로 제비 한 쌍이 날아가고 있어, 정적인 작품에 생동감이 담겨있습니다.\n흑과 백의 대담한 여백 속에 수직 수평선이 기하학적으로 면을 나누고 있는, 중국 현대미술의 대표작입니다."],
    ["2025-11-10", "David Grossman (1984~ )", "미국 콜로라도에 살고있는 '데이비드 그로스만'의 가을가을한 그림입니다.\n그는 세계 여러곳을 다니며 예술적 영감을 키워, 가을의 자연을 회화와 추상 사이에서 자신의 스타일로 그려내고 있습니다.\n고전적 풍경화처럼 사실적인 디테일의 묘사가 없어 단순해보이지만, 그의 작품은 질감과 색감이 남다릅니다.\n어떤 그림은 가을의 멜랑꼴리함을 전해주고, 어떤 작품은 가을의 화려함을 들려주고 있네요."],
    ["2025-11-11", "Egon Schiele의 정물화 (1890~1918)", "에로틱한 그림을 대담하게 그리던 '에곤 쉴레'는 누드화 외에도 풍경화와 초상화를 많이 그렸지만, 전혀 다른 스타일의 정물화도 많이 그렸습니다.\n그의 정물화는 불안한 스타일이 특징인데, 날카롭고 각진 선, 그리고 차분한 색채 구성이 특징입니다.\n형형색색의 도자기라든지 의자 등을 다양한 구도로 배열해, 극적인 효과를 높이고 불안한 긴장감을 만들어냈습니다.다.\n특히 15살에 그린 '페스츄리 빵'이라든지, 16살에 그린 '파란 꽃병에 꽂힌 나뭇가지' 정물화는, 일반적으로 연상되는 '에곤 쉴레'의 미학과는 매우 다른 작품입니다.\n'쉴레'의 타고난 재능을 뚜렷이 보여주는 정물화입니다.\n스승인 '클림트'의 멘토링을 받으며 비엔나 미술계에서 깜짝 놀랄 만한 천재성을 보이던 '에곤 쉴레'였지만, 그는 당시 유행했던 스페인 독감으로 짧은 인생을 마감하고 말았답니다."],
    ["2025-11-12", "Alexandr Deyneka (1899~1969)", "철도 노동자의 아들로 태어난 '데이네카'는 러시아의 모더니스트 구상화가입니다.\n인민화가였기에 노동자를 소재로 한 공산당 선전용 그림을 많이 그렸죠.\n소비에트 주제에 대한 삶의 방식을 시각화하려는 독특한 화법을 터득했습니다.\n사회주의 리얼리즘이 유행하던 그때, 경쟁과 승리, 스포츠와 노동 등을 소재로 그린 그의 작품에는 힘과 에너지와 리듬이 가득차 있습니다.\n넓게 트인 평원에서 장거리 달리기하는 여자 선수들, 축구 선수, 골키퍼, 스키, 스케이트 등 다양한 종목의 운동선수들을 만나보세요"],
    ["2025-11-13", "브르타뉴로 간 고갱", "증권회사에 다니던 '고갱'이 본격적으로 그림을 시작한 것은 파리증권시장이 붕괴된 1882년, 고갱의 나이 30대 중반이었습니다.\n경제적으로 어려웠지만 그림에 열정을 보이던 고갱은, 생활비가 적게 드는 '브르타뉴 Brittany'로 갔습니다.\n그곳엔 예술가 마을이 있고, 프랑스와는 전혀 다른 켈트족의 역사와 문화와 종교가 있었죠.\n이국적인 마을 브르타뉴에 도착한 고갱은, 그곳에서 많은 영감을 받아 원시적인 작품을 그리기 시작했습니다.\n'에밀 베르나르'의 영향을 받은 '설교 후의 환상' 작품에는, 당시 짝사랑하던 베르나르의 여동생 '마들렌'을 작품 왼쪽에 그려넣고, 오른쪽 귀퉁이에는 자신을 사제의 모습으로 그려넣기도 했죠.\n'고흐'에게는 '씨름하는 아이들'을 편지에다 그려 보내며, 이곳이 마음에 들거라고 추천하기도 했습니다.\n전통의상을 입은 여인들이 기도하는 '황색 그리스도' 작품 역시 이곳 브르타뉴에서 그렸습니다."],
    ["2025-11-14", "Yoshida Hiroshi (1876~1950)", "'요시다 히로시 吉田 博'는 20세기의 일본 목판화가입니다.\n4대에 걸쳐 여덟명이 목판화 예술가로 활동했던 요시다 가문에 양자로 들어와 딸과 결혼하였죠.\n그는 인도, 미국, 유럽 등 여러나라를 여행하면서 얻은 소재들을, 일본의 전통 목판화인 '우키요에 浮世繪' 스타일로 표현했습니다.\n나무판에 섬세하게 조각된 가느다란 선과 선명한 색채, 빛의 표현이 무척 감성적인 작가입니다.\n90년 전 당시의 서울의 창경궁도 있고, 평양의 대동문과 대동강 강가에서 빨래하는 아낙들의 모습도 찾을수 있군요."],
    ["2025-11-15", "Werner Berg (1904~1981)", "오스트리아 화가 '베르너 베르크'는 어릴 때부터 화가가 되고 싶었으나, 전쟁중이라 그럴수가 없었습니다.\n정치학 박사학위까지 마친 후에야 드디어 비엔나 미술아카데미에서 그림 공부를 시작했답니다.\n그리고 결혼 후에는 알프스의 산골마을로 들어가 화가 겸 농부로 일했습니다. 대부분의 작품을 일상적인 시골생활에서 모티브를 얻었죠.\n초기엔 화가로서 명성도 얻었지만, 나치시대 한때 그의 작품은 '타락한 예술'로 전락한 적도 있었답니다.\n색감이 매력적이며, 산골짜기 사람들의 모습에 호감이 갑니다. "],
    ["2025-11-16", "Joan Miro (1893~1983)", "스페인의 시계공 집안에서 태어난 '호안 미로'는 입체파 야수파 등 모든 사조의 영향을 받았으나, 자신만의 초현실주의 세계를 만들었습니다.\n특히 '여인과 새, 별'을 주제로 한 작품이 많은데, 생기발랄한 색감과 붓터치로 상징 이미지와 기호를 그림에 사용했습니다. 그에게 여인은 우주였고, 새는 자유를 표출하는 소재였죠.\n초기에 얇은 선으로 그려지던 기호는, 배경이 점점 단순해지고, 검은색의 굵은 선으로 변하면서 내면을 암시하는 깊이가 더해졌습니다.\n프랑스 극작가 '이오네스코'는 '미로의 작품은 춤추는 정원이고, 꽃과 같은 색의 오페라'라고 극찬했습니다.\n오뚜기가 만드는 진라면도 호안 미로의 옷을 입고 아트 콜라보레이션을 시도한 적이 있답니다."],
    ["2025-11-17", "Louis Anquetin (1861~1932)", "프랑스 화가 '루이 앙케탱'은 외가가 말 사업을 크게 하던 집안이라 말타기를 즐겼으며, 말 그림도 많이 그렸습니다.\n스무살 조금 넘어 로트렉을 따라 몽마르트를 들락거리며 그림과 환락을 배웠고, 얼마 후엔 고흐와도 친구가 되었죠.\n앙케탱이 26살 때 그린 '클리시 거리 Avenue de Clichy' 작품은, 이듬해 고흐가 '밤의 테라스' 작품을 그릴 때 영향을 받았었죠.\n푸른 하늘은 점점 어두워지고 카페에서 새어나오는 노란 불빛이 사람들의 발길을 붙잡고 있는 것 같네요.\n평생 특정한 화법을 고집하지 않고 여러가지 기법을 시도했답니다.\n인상파가 빛의 중요성을 강조한 나머지 사물의 윤곽을 무너뜨린다는걸 깨닫고, 외곽선을 그린 다음 그 안에 색을 펴바르는 기법도 개발했죠.\n하지만 고흐나 고갱의 그림자에 묻혀, 잊혀진 화가가 되고 말았답니다."],
    ["2025-11-18", "Jakub Schikaneder (1855~1924)", "체코 화가 '야쿱 쉬카네더'는 지독히도 가난한 형편에도 불구하고, 가족의 예술 사랑에 대한 지지 덕분에 뮌헨 유학을 마치고 그림도 계속 그릴 수 있었습니다.\n평생을 따라다닌 인간의 고통과 슬픔의 그늘이 그의 작품에 배어 있습니다.\n어두운 안개가 가득 찬 그림 속에는 늘 우울하고 소외된 인물들이 자리하고 있답니다.\n그가 묘사한 블타바강의 카를교 (Charles Bridge)라든지 트램이 다니는 프라하 시내 풍경들도 한없이 무겁고 쓸쓸하기만 합니다."],
    ["2025-11-19", "Maxfield Parrish (1870~1966)", "20세기의 미국 화가 '맥스필드 패리쉬'는 몽환적인 색감으로 동화같고, 전설같고, 신화같은 그림을 그렸습니다.\n그는 색깔의 광택 효과를 내기 위해 여러가지로 실험하고 개발했는데, 하늘의 푸른색은 특별히 화가의 이름을 따서 '패리쉬 블루'라고 불린답니다.\n그는 순수미술보다는 디자인과 일러스트에 재능이 뛰어났죠. 그래서 책 속의 삽화를 많이 그렸답니다.\n'아라비안나이트'를 비롯해, 벽화, 달력, 여러 동화책 삽화 등 900여점의 작품을 남겼습니다.\n미술사는 순수미술 중심이고 화단에서는 상업미술가를 잘 인정해주지 않지만, 그의 상상력과 창의력은 그 누구보다도 뛰어났습니다."],
    ["2025-11-20", "Paul Signac (1863~1935)", "파리에서 건축 공부를 하던 '폴 시냐크'는 18살 때 전시회에 걸린 '모네'의 그림을 보고 화가가 되기로 결심했습니다.\n이후 '쇠라'를 만나면서 빛과 색채에 눈을 뜨게 되었고, 색을 과학적으로 분석하여 '점묘법'을 개발했죠.\n차가운 색을 많이 쓴 '쇠라'에 비해, '시냐크'는 따뜻한 색을 즐겨 사용했답니다.\n그는 물감을 팔레트에서 섞지 않고, 작은 점과 얼룩을 캔버스에 나란히 배치함으로써 보는 이의 눈에서 색이 혼합되도록 유도하는 방법을 썼습니다.\n비교적 큰 모자이크의 묘법으로 표현한 그는 픽셀의 원조랍니다."],
    ["2025-11-21", "Renoir (1841~1919)", "인상주의의 대표적인 화가, '르누아르'는 여성인물화를 주로 그렸지만, 아름다운 풍경화도 많이 그린 '색채의 마술사'입니다.\n재봉사의 아들로 자란 그는, 가난 때문에 13살 때 학교도 중퇴하고 도자기 공장에서 그림을 그렸죠. 그러면서 색채 사용법을 익혔습니다.\n하지만 4년 후 공장이 기계화되자 실직하고 말죠.\n르누아르는 실망하지 않고 박물관 명화를 따라 그리며 공부했답니다. 결국 21살엔 국립미술학교 입학을 합니다.\n르누아르 그림의 특징은, 부드러운 솜에다 물감을 묻혀 톡톡 두들긴 것처럼 경계가 뚜렷하지 않고, 그 위로 빛이 반사되어 빛의 생동감이 느껴지는 것이죠.\n대충 그리듯 슬쩍슬쩍 문지른 붓터치이지만, 멀리서보면 놀랍게도 바람에 살랑이는 나무와 풀들이 보인답니다.\n말년엔 류머티즘 관절염을 크게 앓았는데, 손가락 사이에다 붓을 묶어서 그림 그리는 열정을 보이며 5000여 점의 작품을 남겼습니다. "],
    ["2025-11-22", "Huang Yongyu 黄永玉 (1924~2023)", "중국의 예술가 '황용위'는 100년 전 후난성의 가난한 집에서 태어났습니다.\n독학으로 문학과 예술을 공부하여, 소설과 수필 등 문학 작품을 발표하는 것 외에도 판화와 회화 작품 창작에 전념했죠.\n신선한 주제를 다채로운 색깔로 표현한 채색 수묵화 작품에는 유머와 메시지가 담겨 있습니다.  \n1960년대 중반 문화혁명 때는 공산당의 박해도 많이 받았는데, 3년 넘게 노동수용소에 끌려가기도 했습니다.\n그가 자주 그리는 올빼미가 늘 한쪽 눈을 감고 있는 것은, 정부 관리들의 불의에 눈을 감는 것이라고 합니다."],
    ["2025-11-23", "Maurice Utrillo (1883~1955)", "몽마르트의 화가 '모리스 위트릴로'는 인상파 화가들의 인기모델이었던 '수잔 발라동'의 사생아로 태어났습니다.\n불우한 어린 시절부터 알콜중독자가 되었으나, 어머니 '발라동'의 권유로 그림을 그리기 시작했죠.\n그의 작품들은 거의가 파리 몽마르트의 골목골목 풍경인데, 그림을 통해 파리에서의 고독과 소외를 잘 표현했습니다.\n어두웠던 청춘의 시기에는, 회반죽을 섞어바른 흰 건물에 열중해 집집마다 희끄무레하고 때묻은 벽을 그렸습니다.\n이 때를 그의 '백색시대'라 하였고, 서른살이 넘자 '색채시대'를 맞아 색깔이 풍부하고 생동감 넘치는 작품들을 그렸답니다."],
    ["2025-11-24", "Georges Seurat (1859~1891)", "신인상주의 화가 '조르주 쇠라'는 색을 분석하여 점으로 표현한 점묘파 화가입니다.\n그가 20대 중반, 무려 3년에 걸쳐서 그린 '그랑드 자트 섬의 일요일 오후'는 가로 폭이 3m가 넘는 대작이랍니다.\n아무도 없는 텅 빈 섬을 그리기도 하는 등 연습작품만도 60점 넘게 그렸죠.\n인상파 화가들의 마지막 전시회에서 이 작품을 처음 선보였는데, 수많은 점으로 그려진 3m 짜리 작품이 전시장 맨 끝에 있는 조그만 방에 전시되는 바람에 관람자들은 제대로 감상할 수는 없었답니다.\n이 작품에 애착이 많았던 '쇠라'는 몇 년 후에 그린 '모델들' 작품에도 '그랑드 자트 섬의 일요일 오후'의 일부를 그려 넣었답니다.\n색채 미술에 물리학, 광학, 기하학을 응용한 '쇠라'는 이런 얘기를 자주 했다고 합니다.\n“어떤 사람은 내 그림에서 시(詩)가 보인다고 하지만, 내게 보이는 건 과학뿐이다.”"],
    ["2025-11-25", "Turner (1775~1851)", "자욱한 안개비 속에서 흰 연기를 내뿜는 증기기관차, 그리고 템즈강 철교를 빠르게 달려오는 기차의 속도감.\n빛과 대기의 몽환적인 순간을 추상적으로 표현한 '터너'의 이 풍경화는, 훗날 모네 등 인상파 화가들에게 큰 영향을 준 작품입니다.\n런던에서 이발사의 아들로 자란 '터너'는 풍경을 있는 그대로 그리지 않고, 그림 속 사물이나 공기의 움직임까지 빛과 색으로 표현했죠.\n20대 초반 '바다의 어부들'을 그린 이후, 거친 바다와 거센 풍랑을 드라마틱하게 그린 영국의 국민화가입니다.\n특히 트라팔가 해전에서 커다란 승리를 거둔 '테메레르호'가 세월이 흘러 해체되기 위해 예인선에 이끌려 항구로 들어오는 그림은, '영국의 가장 위대한 미술작품'으로 선정되기도 했답니다.\n영국의 20파운드 지폐에는 이 작품이 '터너'의 명언과 함께 인쇄되어 있습니다.\n'빛은 그러므로 색이다 Light is therefore colour.'"],
    ["2025-11-26", "장욱진 (1917~1990)", "영원한 동심의 작가 '장욱진' 화백은 한국적인 정서와 평화로운 이상향을 작품에 담고, 서정적 풍경을 간결하면서도 밀도있게 그렸습니다.\n까치와 나무, 해와 달 등 몇가지 소재들을 반복해서 그린 그의 작품은 민속적이고, 토속적인 정체성이 뚜렷합니다.\n1951년 전쟁중에 그린 '자화상'은 누렇게 곡식이 익은 논길 사이로 연미복 차림의 신사가 팔자걸음을 걷는 모습인데, 빼앗겨버린 현실을 역설적으로 표현한 작품입니다.\n장욱진 화가가 나무나 까치 외에도 많이 그린 소재는 '가족'이랍니다.\n처음으로 작품을 팔아 번 돈으로 막내딸의 바이올린을 사주었던 '가족' 작품은 최근 일본에서 60년만에 돌아왔죠.\n그리고, 불교신자인 아내가 기도하는 모습을 보고 아이디어가 떠올라 화실에서 일주일 동안 몰두하여 그린 작품 '진진묘'는 부인의 법명을 제목에 달고 있답니다."],
    ["2025-11-27", "Michael Sowa (1945~ )", "독일 화가 '미하엘 소바'의 작품은 기발하고 초현실적입니다.\n동화책 삽화를 그린 것이 계기가 되어 전세계에 알려졌는데, 영화 '아밀리에'에서도 그의 작품이 등장하죠.\n토끼와 핑크 돼지 등이 주인공인데, 결코 밝은 분위기는 아니지만 웃음을 자아내는 페이소스가 담겨있는 일러스트들입니다.\n때로는 고전 거장들의 작품을 패러디하여 풍자적인 유머를 담고 있는 그의 작품은 포스터, 메모 카드, 엽서, 달력 등으로 많은 사람들에게 사랑받고 있답니다."],
    ["2025-11-28", "Alberto Giacometti (1901~1966)", "화가인 아버지의 영향을 받아 그림을 그리던 청년 자코메티는 거울에 비친 자화상을 강한 느낌으로 그린 후, 스위스를 떠나 파리로 향합니다.\n그곳에서 입체파와 초현실주의를 경험하다가 조각을 시작하게 되었죠.\n대표작은 '걸어가는 사람'.\n부러질 것처럼 앙상한 사람이 큰 보폭으로 걷는 인간상입니다.\n2차대전을 겪으며 존재의 불안함을 느꼈고, 그럼에도 불구하고 어디로 가야 하는지는 몰라도 당당히 일어서서 걸음을 내딛는 모습입니다.\n그의 예술적 철학은 덜어내고 비워낸 형태에서 '본질'만을 남겨두는 것입니다.\n연극 '고도를 기다리며'의 작가 '사무엘 베케트'가 자코메티에게 무대 디자인을 부탁한 것도 이러한 실존주의 철학이 서로 통했기 때문입니다.\n앙상한 나무 한그루만 있는 텅 빈 무대에는, 오지 않는 고도를 기다리는 사람들과 어디로 가는지는 몰라도 걷는 사람들이 있습니다."],
    ["2025-11-29", "이중섭 (1916~1956)", "평양의 금수저 출신인 大鄕 '이중섭'은 유학시절 미술부 후배인 '마사코(山本方子 1921~2022)'와 사귀었습니다.\n1945년 원산에서 결혼해, 두 아들을 두었죠.\n전쟁이 나자 부산 제주 통영으로 피난을 다녔지만, 서귀포 바닷가에서 두 아들과 함께 게를 잡고 물고기 잡던 시절은 한없이 즐거웠죠.\n하지만 가난에 시달리던 1952년, 부인과 두 아들을 일본으로 보내고, 이중섭은 줄곧 재회를 염원했습니다.\n'선물을 잔뜩 사 갈테니 건강하게 기다려주세요' 라며 가족의 모습을 그려 넣은 편지는 진한 그리움으로 채색되어 있습니다.\n엽서에도, 은박지 담배껍질 (은지화 銀紙畵)'에도 행복한 추억이 묻어 있습니다.\n소달구지에 가족을 태우고 남쪽나라로 가는 그림 '길 떠나는 가족'은, 그리움을 담은 이중섭의 애절한 편지입니다.\n대표작은 '황소'. 강한 붉은색을 배경으로 주름 가득한 황소의 묵직한 모습을 거칠게 표현했습니다."],
    ["2025-11-30", "Book Cover", "소설책도 미술작품과의 어울리는 궁합이 있군요.\n민음사에서 출판한 헤밍웨이 단편선은 '마티스'의 작품들과 매칭을 시켰습니다.\n'참을 수 없는 존재의 가벼움' 등을 쓴 밀란 쿤데라의 소설은 '르네 마그리트'의 초현실주의 작품들과 어울리며, 요시모토 바나나의 쉽고 담백한 소설은 '나라 요시모토'의 그림들을 표지로 장식했습니다.\n'무라카미 하루키'는 그림을 대충 그리는 '안자이 미즈마루'와 평생 손잡고 있으며, '귄터 그라스'는 '양철북'의 표지를 직접 그렸답니다.\n \n패션 디자이너 '이상봉'은 조선시대 판타지 소설 '구운몽'의 표지에 직접 수를 놓기도 했습니다 .\n문학가와 미술가를 상상하며 책 표지를 감상해보세요.\n헤밍웨이 X 마티스\n밀란 쿤데라 X 르네 마그리트\n요시모토 바나나 X 나라 요시모토\n이원태 X 에곤 쉴레\n귄터 그라스 X 귄터 그라스\n구운몽 X 이상봉"],
    ["2025-12-01", "하종현 (1935~ )", "경남 산청 출신의 하종현 화백은 단색화의 대가입니다.\n한국전쟁 후 캔버스 살 돈이 없어, 먼 나라에서 원조물자 식량을 담아왔던 마대자루를 사다가 캔버스로 썼습니다.\n올이 굵고 곧은 마대의 뒷편에다 물감을 밀어넣어 앞면에 삐져 나오도록 했죠. 이른바 '배압법(背押法)' 입니다.\n마대의 구멍 틈새로 돋아나온 물감 기둥은 마치 폐허가 된 땅 위에 돋아난 새싹처럼 보입니다.\n어떤 작품은 다시 하나의 색으로 덮이기도 하고, 어떤건 주룩주룩 빗금으로 할퀴어지면서 통일적으로 정리가 됩니다. \n완성된 작품에선 고요하면서도 묵직한 에너지가 전해지네요.\n노화가의 연작 '접합(Conjuntion)'은 지금도 계속 진화되고, 확장되고 있습니다."],
    ["2025-12-02", "William Hays (1956~ )", "미국의 판화가 '윌리엄 헤이즈'는 리놀륨 판화로 작품을 만듭니다.\n'리놀륨 판화'라는 것은 어릴적 미술시간에 조각칼로 파내던 까만 고무판 (리놀륨판)을 생각하시면 됩니다.\n눈 위에 반사되는 눈부신 햇살, 흰 눈에 따뜻하게 비치는 노란 불빛, 붉은 노을 등 아름다운 풍경들이 정교하게 묘사되어 있습니다.\n작가는 젊은 시절 붓으로 유화작품을 그리다가, 좀더 저렴한 가격에 작품을 판매하기 위해 독학으로 판화를 시작했답니다.\n처음엔 간단한 재료만으로 시작했는데, 스텐레스 숟가락으로 조각 고무판을 문질러가며 판화 프린트를 시작했죠.\n최근에도 여전히 손으로 프린트를 하지만 이젠 여러가지 도구도 사용하고, 아홉가지 색상을 사용하는 복잡한 판화의 매력에 빠졌다고 합니다.\n디테일이 살아있는 리노컷 (Linocut) 작품을 감상하세요."],
    ["2025-12-03", "Igor Grabar (1871~1960)", "러시아 후기인상주의 화가 '이고르 그라바르'는, 사실주의의 대가 '일리야 레핀' 아래에서 미술을 배우고 활동했습니다.\n제정 러시아와 소련, 두 시대를 모두 경험한 그는, 인상주의와 모더니즘을 결합한 자신만의 스타일을 만들어, 러시아 풍경에 새로운 의미를 부여했습니다.\n어느날, 자작나무 숲 속에서 자연광의 순간적인 변화를 관찰하다가 무지개 색이 찬란하게 빛나고 있는 것을 보았답니다.\n푸른 겨울 풍경을 그린 그의 캔버스에서 나무는 하얗게 빛나고, 나뭇가지들은 춤을 추며 새로운 색조를 만들어냈고 있습니다.\n \n러시아의 겨울 풍경을 특히 많이 그린 그는, 화가이자 미술사학자였기에 방대한 러시아 미술사를 총정리하여 출판하기도 했죠.\n1905년 파리에서 '고흐' 작품 '아를의 침실'을 보고난 후 깊은 감명을 받아, 비슷한 스타일로 '봄바람'이라는 작품을 그리기도 했답니다."],
    ["2025-12-04", "Nicholas Roerich (1874~1947)", "러시아에서 태어난 '니콜라스 뢰리히'. 그는 화가이면서 철학자이고 무대예술가이기도 했습니다.\n1913년 '디아길레프의 뤼스발레단'이 '봄의 제전'을 초연할 때, 무대 디자인과 의상은 '니콜라스'가 맡았으며, 안무도 '니진스키'와 공동창작이었습니다.\n뿐만 아니라 작곡가 '스트라빈스키'와 함께 대본작업에도 큰 역할을 한 예술가입니다.\n아내 '헬레나'를 만나면서 동양철학과 종교에 대한 관심이 커졌죠.\n그리고, 러시아혁명 때 탈출하여 미국으로 건너갔답니다.\n나이 오십 무렵, 니콜라스는 가족들을 다 데리고 그토록 가고 싶어했던 인도와 티베트, 히말라야 등 중앙아시아 탐험길에 나서게 됩니다.\n그곳에서 영감을 받아 대자연의 풍경과 신비로운 주제의 그림 수백점을 남겼습니다.\n러시아에서 42년, 미국에서 3년, 히말라야에서 20년을 살았던 예술가의 작품에서는 우주의 메시지가 들리는 듯합니다."],
    ["2025-12-05", "Fern Isabel Coppedge (1883~1951)", "겨울 풍경으로 유명한 미국의 인상주의 화가, '페른 이사벨 코페지'는 일리노이의 시골마을에서 태어났습니다.\n그녀가 본격적으로 그림을 공부한건 결혼 이후였죠.\n고등학교 생물선생이던 남편은 그녀의 잠재력을 알아보고 적극 지지하고 후원했답니다.\n명문대학에서 교육도 받고, 여러 그룹활동을 통해 인정을 받고 찬사도 받았죠.\n하지만 정작 중요한 전시회에선 늘 초대받지 못했고 평론가들도 외면했습니다. 여성이어서 차별받고, 불공평한 대우를 받았죠.\n그녀는 한마디 불평도 없이, 오히려 더 열정적으로 그림을 그렸습니다.\n강변에 'Boxwood'라는 스튜디오를 짓고, 눈보라가 그친 후엔 이젤을 들고 밖으로 나가 손가락이 꽁꽁 얼어붙을 때까지 두텁게 붓질을 했습니다.\n구불구불한 언덕 사이의 계곡과 작은 마을, 그리고 차가운 겨울 공기와 반짝이는 햇빛은 그녀의 시그니처 풍경입니다."],
    ["2025-12-06", "Gustav Klimt (1862~1918)", "클림트 X 베토벤'\n1902년, ‘클림트’는 비엔나의 제체시온 (Secession) 건물의 내부 벽에다 “베토벤 프리즈 (Beethoven Frieze)” 라는 34m짜리 벽화를 그립니다.\n그림은 베토벤 9번 교향곡을 소재로 했습니다.\n행복에의 열망을 시작으로, 적대 세력과 악, 인간의 연약함, 황금 갑옷 기사 등을 거쳐 '온세상에 보내는 입맞춤'으로 3면의 벽화는 마무리 됩니다.\n작품이 완성된 후 이 자리에서, '말러'가 직접 지휘하여 ‘베토벤’의 '합창교향곡 4악장 환희의 송가'를 연주했답니다.\n지휘자 ‘클라우디오 아바도’와 빈필이 연주한 베토벤 교향곡 전집은 “베토벤 프리즈”를 음반 커버로 장식하고 있습니다.\n클림트가 그린 '슈베르트', 그리고 클림트의 '죽음과 삶' 작품을 커버에 담은 ‘말러 음반'도 함께 구경해보세요"],
    ["2025-12-07", "Pierre Adrien Sollier (1982~ )", "프랑스 아티스트 '피에르 아드리앙 솔리어'는, 유명한 명화 속 주인공을 '미니어처 장난감 인형'으로 바꿔 그렸습니다.\n다빈치, 고흐, 모네 등 위대한 거장의 작품에다 '플레이 모빌 피규어'를 믹스한 기발한 발상은 웃음을 자아내는군요.\n눈을 표현한 두개의 작은 점과 스마일 - 레고 장난감의 단순한 이 표정에서 많은 상상력이 더해져 예술적 캐릭터가 만들어졌답니다.\n예술의 옷을 입은 레고의 무한 변신 작품들을 보면서, 원작이 어떤 작품인지 상상해보세요~"],
    ["2025-12-08", "샤갈(1887~1985)과 벨라", "벨라루스의 시골마을 비쳅스크에서 청어 도매상인의 아들로 태어난 '샤갈'은, 20대 초반 고향마을에서 14살 짜리 소녀 '벨라(1895~1944)' 를 처음 만났습니다.\n첫눈에 사랑에 빠졌고, 부모의 반대를 무릅쓰고 1915년에 결혼을 하죠.\n결혼식을 열흘 앞둔 생일날, 샤갈은 벨라의 뒤에서 날아와 입 맞추는 걸작을 완성하였습니다.\n감격한 벨라는 작품 제목을 '생일'이라 지었죠.\n그리고 샤갈은 많은 작품 속에다 벨라와 딸 이다와의 사랑을 담았습니다.\n특히 동화처럼 하늘을 두둥실 떠다니는 연인의 모습으로 황홀한 감정을 표현하였습니다.\n파리로 이사한 후에는 '장 콕토' 시에서 제목을 따와 '에펠탑의 신랑신부'라는 작품도 그렸답니다.\n1944년 아내 벨라가 갑자기 병으로 죽자 한동안 그림을 못 그리다가, 딸의 응원에 힘을 얻어, 고향 마을에서의 벨라와의 추억과 결혼식의 기억을 다시 그리기도 했답니다."],
    ["2025-12-09", "Madama Cezanne", "'사과' 정물화로 유명한 '세잔'은, 그의 아내 '오르탕스 피케 Marie-Hortense Fiquet'의 초상화도 많이 그렸습니다.\n하지만 세잔이 그린 '마담 세잔'은 워낙 무표정해 초상화라기보다 정물화에 가까운 느낌이 듭니다.\n그림 속 사물을 원통과 사각형 등 입체적인 도형처럼 표현했기에 더욱 무겁게 느껴지네요.\n실제로 세잔은 모델이 조금만 움직여도 불같이 화를 내며, '사과처럼 가만히 앉아있으라'고 소리쳤다고 합니다.\n은행가의 아들이었지만 정작 자신은 가난했던 '세잔'이 30살 때, 제본사이자 모델이던 19살의 '오르탕스 피케'를 처음 만났죠.\n무뚝뚝한 그녀와 괴팍한 성격의 세잔은, 미술도 결혼도 반대하는 아버지 몰래 동거를 시작했답니다.\n아들도 낳았지만 17년이 지나서야 결혼식을 하게 됩니다.\n그러나 너무 늦었죠. 두사람의 열정은 이미 식어버렸고, 마담 세잔은 도박과 낭비로 유산마저 날려버렸답니다."],
    ["2025-12-10", "Vanessa Bell (1879~1961)", "영국의 귀족 가문에서 나고 자란 '바네사 벨'은, 부모의 죽음과 의붓형제들과의 불화 때문에, 여동생 '버지니아 울프'를 데리고 집을 떠났습니다.\n박인환의 시, '한 잔의 술을 마시고 버지니아 울프의 생애와 목마를 타고 떠난 숙녀의 옷자락을 이야기 ..' 라는 시에 등장하는 바로 그녀, '버지니아 울프' 입니다.\n \n바네사와 버지니아 자매가 정착한 곳은 블룸즈버리. 이곳에서 많은 예술가들과 함께 새로운 문화운동을 이끌어가죠.\n자매를 주축으로, 자유로운 생각과 세련된 미적 감각을 지닌 예술가들이 모인 이 그룹은, 20세기 영국의 문화와 지성의 산실이기도 했습니다.\n언니 '바네사'는 동생의 초상화도 많이 그렸으며, 동생 '버지니아'의 소설 '자기만의 방'과 다른 작품들의 표지 그림을 모두 디자인했답니다."],
    ["2025-12-11", "Ramon Casas (1866~1932)", "스페인 부유한 집안에서 태어난 '라몬 카사스'는 스페인과 벨 에포크 시대의 파리 양쪽에서 인기를 얻었던 화가입니다. \n10대의 나이에 잡지를 만들고, 파리에까지 가서 그림을 발표하여 인정을 받았죠.\n그의 작품에는 고전주의와 프랑스 인상주의가 동시에 나타나고, 자신만의 카탈루냐 모더니즘도 확립되고 있습니다.\n'무도회가 끝난 뒤' 지친 몸을 그대로 녹색 소파에 던진 여인의 그림은, 책 표지 등으로 잘 알려진 작품입니다.\n몽마르트에 '4마리의 고양이' 카페를 마련하고 전람회를 여는데 중요한 역할을 했으며, 자신이 자전거 타는 그림은 지금도 그 카페에 걸려 있답니다."],
    ["2025-12-12", "대리석 Marble 조각", "수만년에 걸쳐 퇴적된 광물이 긴 시간 열과 압력에 의해 쪼개지고 뭉개지며 단단하게 굳어진 돌이 대리석입니다. \n그렇게 오랜 세월에 걸쳐 만들어진 대리석의 무늬가 자연이라면, 인간이 대리석을 연마라는 것은 자연의 예술을 재해석하는 것이라 하겠습니다.\n500년 전 미켈란젤로가 '다비드'의 아름다움을 위해 대리석을 재료로 선택했듯이, 고대 그리스 로마시대부터 많은 예술가들이 대리석으로 훌륭한 예술품을 만들었죠.\n300년 전 이탈리아의 한 조각가는 그물에 걸린 사람과 그 그물까지도 섬세하게 조각했답니다.\n멋진 대리석 조각품들에는 성모를 감싼 베일의 투명함이, 때로는 피부의 질감과 윤기까지도 놀랄 만큼 정교하게 만들어져 있습니다.\n다비드의 손등에 난 핏줄, 서풍에 흩날리는 치마자락, 레이스의 섬세함까지 표현한 대리석 조각품들을 감상하세요."],
    ["2025-12-13", "William Kurelek (1927~1977)", "우크라이나 이민자 출신의 캐나다 화가, '윌리엄 쿠렐렉'의 겨울이야기는 동화처럼 즐겁습니다.\n하얗게 눈덮인 들판에서 아이들은 토끼사냥도 하고, 썰매타고, 캐나다답게 빙판에서 아이스하키도 즐기고 있습니다. \n화가는 천진난만한 아이들의 겨울 풍경을 재미있게 표현했지만, 정작 자신은 전쟁같은 삶을 살았습니다.\n젊은 시절부터 우울증과 조현병에 시달렸으며, 정신병원 감금, 자살 시도 등의 시련이 있었답니다.\n그를 구제한 것은 결국  예술이었습니다. 아름다움이 그를 평화롭게 만들었죠."],
    ["2025-12-14", "Carl Larsson (1853~1919)", "스웨덴의 국민화가라 불리우는 '칼 라르손'은 어린 시절 집안 형편이 어려웠고, 아버지의 가정폭력으로 매우 어두운 시기를 보냈습니다. \n하지만 아내와 결혼 후 행복한 가정을 꾸려나갔으며, 주로 자신의 실제 가정생활을 많이 그렸답니다.\n장인이 마련해준 스웨덴 시골 마을에 정착해 불우한 어린 시절을 보상받듯 화목한 가정을 꾸렸죠. \n딸아들 여덟 명을 두었고, 그들은 라르손의 단골모델이 되었습니다.\n그의 그림 속에는 특별한 행사가 있는 것이 아니고, 늘 평범한 순간들과 가족에 대한 깊은 사랑이 고스란히 담겨 있습니다.\n라르손 특유의 안락한 스칸디나비아풍 표현 방식은, 스웨덴 가구회사 이케아 디자인에 영감을 주었답니다. "],
    ["2025-12-15", "Gustav Wentzel (1859~1927)", "구스타프 웬첼'은 시골 풍경을 많이 그린 노르웨이 화가입니다.\n22살 때 그가 그린 작품 `(꼽추) 목수의 작업장`은, 그림은 훌륭하지만 고귀함과 아름다움이 부족해 화려한 살롱전에는 어울리지 않는다고 거절 당했답니다. \n이에 화가는 작품을 들고 미술협회에 가서 항의를 하고, 다른 작가들도 전시를 거부했습니다. 이 사건은 노르웨이의 낡은 예술관에 대해 큰 파문을 일으켰답니다.\n국가장학금을 받아 유학도 다녀왔지만, 그림은 팔리지 않고 집은 경매로 넘어가기까지 했습니다.\n아내는 아이들을 데리고 미국으로 가 가정교사 일을 하며 화가가 그림을 그릴 수 있도록 도왔습니다.\n결국 그는 `이민자들`이라는 걸작을 탄생시키기도 했습니다.\n재능있는 예술가로 인정도 받았지만 평생을 재정적으로 쪼들린 화가에게는 그래도 현명한 아내가 있어, 그가 죽고난 후 화가에 대한 책도 쓰고 작품도 널리 알려졌답니다."],
    ["2025-12-16", "신사임당 (1504~1551)", "율곡 이이의 어머니이자 엄친딸의 표본인 '신사임당'은 시서화(詩書畵)에 능한 예술가입니다.\n강릉에서 태어나 어렸을 때부터 풀벌레와 포도를 그리는데 남다른 재주를 가지고 있었죠.\n특히 그녀가 그린 `초충도(草蟲圖)`는 단순한 주제, 간결하고 안정된 구도, 섬세하고 부드러운 묘사력과 산뜻한 색채감이 특징입니다.\n가난한 부인이 옷을 빌려 입고 잔칫집에 왔는데, 하인이 음식을 쏟아 치마에 얼룩이 져 난감해하자, 얼룩자국에 포도송이를 그리고 그 그림을 팔아 새옷을 사게 했다는 일화가 있죠.\n신사임당이 화폐 모델인 5만원권에는 그녀의 `묵포도도 墨葡萄圖`가, 율곡 이이가 모델인 5천원권에는 `수박과 여치` `맨드라미와 개구리`의 그림이 담겨져 있습니다."],
    ["2025-12-17", "Jef Bourgeau (1950~ )", "미국 디트로이트에서 활동하는 '제프 부르조'는 사진작가이자 화가이며, 큐레이터입니다.\n그의 작품 컨셉은 매우 다양하며, 추상적이고 상징적입니다. \n작품의 결과물보다는 창작과정을 더 중요시하는 '개념 예술가 (Conceptiual Artist)'이죠.\n1996년, 그는 디트로이트에 'MONA (Museum of New Art)' 미술관을 설립하기도 했습니다.\n다양한 스타일의 현대미술을 창작하는 그의 작품들 중, 가장 서정적인 회화 작품은 환상적인 색과 빛이 겨울동화를 들려주네요."],
    ["2025-12-18", "Jean Paul Lemieux (1904~1990)", "캐나다 퀘벡이 고향인 '장 폴 르미유'는 '광활한 공백'의 화가입니다.\n파리에서 미술과 광고를 공부하고 돌아온 후, 인상주의에서 영향을 받은 작품들을 그렸고, 평론과 교육계에서도 일했습니다.\n그의 작품은 점차 미니멀리즘으로 바뀌고, 황량한 풍경 속의 인물들을 그리게 되었죠.\n안정적인 수평선 구도를 사용했음에도 긴장감이 드는 그의 작품에는, 공간과 시간이 암시적으로 담겨 있습니다."],
    ["2025-12-19", "천경자 (1924~2015)", "전남 고흥에서 태어난 '천경자'는 전통적인 한국화를 벗어나, 짙은 색채의 채색화와 환상적인 세계관으로 미술의 새로운 영역을 개척했습니다.\n그녀의 작품에는 '여인과 꽃과 뱀'이라고 하는 세가지 키워드가 있죠.\n그리고 또 한가지 빼놓을 수 없는 게 '눈을 그리는 방법'입니다.\n생명을 나타내는 눈은 미술작품에서 매우 중요한 느낌을 주는데, 천경자 작품 모델의 눈은 하얀색 동공과 커다란 홍채를 가지고 있습니다.\n그림 속, 그로테스크한 눈에서는 슬프고 흥분된 감정이 전해집니다.\n'내가 내 자식을 몰라보겠느냐?  \n그 작품은 내가 그리지 않았다'고 천경자 화백이 주장하고, 미술계와 법정에서는 진품이라 맞서고 있는, `미인도`의 진위 여부는 아직도 명확하게 밝혀지지 않아 안타깝네요."],
    ["2025-12-20", "Jane Newland (1963~ )", "영국 노퍽주 출신의 일러스트레이터 '제인 뉴랜드'는 섬세하고 현대적인 감각의 자연 풍경을 그리고 있는 작가입니다.\n짤막한 선으로 표현된 마크 메이킹이 그녀 작품의 특징이죠.\n재미난 패턴과 아기자기한 디테일이 돋보이는 그녀는, 컴퓨터로 작품을 만드는데, 마이크로소프트의 Surface Pro와 포토샵 프로그램을 사용한다고 합니다.\n숲과 강, 들판이 있는 시골마을에서 살면서 자연에서 아이디어가 얻어지면 곧바로 디지털 작업을 한답니다.\n동화 속 한 장면 같은 그녀의 작품은 광고 이미지, 축하카드, 아동도서, 잡지, 패션 등에서 많은 인기를 얻고 있습니다.\n그녀가 전하는 크리스마스를 만나보세요."],
    ["2025-12-21", "Michel Delacroix (1933~ )", "프랑스의 현대 화가 '미셸 들라크루아'는 자신이 태어나고, 어린 시절을 보냈던 1930~40년대의 파리 풍경을 그립니다.\n물랭루즈와 에펠탑, 노트르담 성당, 몽마르트 언덕 등 파리의 명소들을 무척 섬세하고 친근한 화풍으로 표현하죠.\n그림을 자세히 들여다보면, 마차와 올드카가 같이 다니고, 제복을 입은 경관, 화려하게 차려입은 파리의 귀부인 등 낭만적인 모습을 만날 수 있답니다.\n예술적 기교 이전에 순수함과 행복함을 전해주는 겨울 동화같은 작품들입니다."],
    ["2025-12-22", "Charles Laval (1862~1894)", "파리에서 태어난 화가, '샤를 라발'은 고흐와 고갱과는 예술적 친구로 지냈습니다.\n고갱과는 브르타뉴의 예술가 마을 퐁타방에서 처음 만났답니다.\n이듬해 1887년, 그들은 의기투합하여 원시를 찾아 파나마로 떠납니다.\n하지만 파나마 운하의 건설 현장에서 막노동 일만 하다가, 두 달만에 카리브해의 마르티니크 섬으로 향하죠.\n화가에게는 낙원과도 같던 그 섬에서 넉달동안 같이 지내며, 화려한 색채와 대담한 구도로 섬마을 사람들과 풍경을 그렸답니다.\n이들의 소문을 들었던 고흐는, 아를에서 같이 지내자고 초대했지만 라발은 가지 못했습니다. \n대신 세사람은 서로 자화상을 선물로 주고 받았죠.\n아를에서 만난 고흐와 고갱은 서로 말다툼하다가 귀를 자르고, 샤를 라발도 고갱과 같은 여인을 사랑하다가 우정도 끝나버렸습니다. \n그리고 몇 해 후, 라발은 32세에 결핵으로 세상을 떠나고 말았답니다."],
    ["2025-12-23", "Jeanna Bauck (1840~1926), Bertha Wegmann (1847~1926)", "스웨덴의 '지아나 버크'와 덴마크의 '베르타 베그만'은 뮌헨에서 만나 평생 친구로 지내며, 예술적 공감을 나눈 화가입니다.\n북유럽에서 온 두 여성은 그림작업을 하는 스튜디오도 같이 쓰면서 서로의 인물화도 그렸죠. \n미소를 머금고 친구를 바라보는 시선에서, 모델과 화가의 깊은 우정이 느껴지네요.\n당시 유럽은 전문성을 가진 여성화가도 사회적 활동에 제약이 따르던 시기였지만, 서로 의지하며 이탈리아와 파리로 그림여행을 가는 등 적극적인 활동을 펼쳤습니다.\n'지아나'는 주로 스튜디오 안에서 정물화나 인물화를 많이 그렸으며, 가끔은 숲 속 야생화와 동물들, 그리고 바닷가 등 한적한 풍경화를 그리기도 했답니다.\n많은 유리천장을 깨고, 덴마크 왕립미술원장까지 지낸 '베르타'는 깊이감 있는 초상화와 풍부한 미학을 담은 정물화 등 많은 작품을 남겼습니다."],
    ["2025-12-24", "Thomas Kinkade (1958~2012)", "'토마스 킨케이드'는 동화같은 크리스마스 그림으로 유명한 미국 화가입니다.\n그의 삶은 'Christmas Cottage'라는 영화로도 만들어졌는데, 줄거리는 이렇습니다.\n크리스마스가 가까워진 어느날, 고향집을 갔는데 어머니가 빚 독촉에 시달리고 있음을 알게 되죠. 집이 은행에 넘어갈 상황이었습니다. \n엄마를 도우기 위해 토마스는 마을에 벽화 그리는 일을 맡게 되고, 어느 날 화가 노인에게서 '사랑하는 사람을 위해 그림을 그려보라'는 조언을 듣게되죠.\n아들은 어머니가 그토록 지키고 싶어하는 고향집을 따뜻하게 그립니다. \n어머니가 기뻐하자 힘이 난 그는 크리스마스 때마다 마을 사람들에게 크리스마스 카드를 직접 그려서 나눠주죠.\n그의 그림은 소문을 타서 유명해지고, 결국 그는 미국에서 가장 유명한 크리스마스 화가가 됩니다. "],
    ["2025-12-25", "화가들의 크리스마스", "고갱'이 브르타뉴에서 그린 `황색의 그리스도`는 매우 온화하고 평온한 느낌을 주는 작품입니다.\n고갱은 타히티 섬에서도 크리스마스와 관련된 그림을 여러점 그렸답니다.\n스웨덴의 '칼 라르손'은 국민화가답게, 가족들의 행복한 모습과 아이들의 크리스마스를 그렸죠. \n미국 '노먼 록웰'은 재밌는 산타클로스를 그렸고, '달리'의 성탄절은 역시나 초현실적입니다. \n병사의 크리스마스와 재봉사의 크리스마스 등 여러 작가들의 노엘을 만나보세요."],
    ["2025-12-26", "박서보 (1931~2023)", "단색화의 거장, 박서보 화백은 연필로 도를 닦듯 끊임없이 반복적인 선을 긋는 ‘묘법 (描法)’ 시리즈로 독자적인 작품세계를 개척했습니다.\n어린 아들이 글씨 쓰려고 흉내내다가 잘 안되니 연필을 마구 휘갈겨 덮어버리는 체념의 모습에서 '비움'의 철학을 얻었다고 합니다.\n20대에 '반(反) 국전(國展)'을 선언하고, 국제 화단에서 먼저 주목받았죠.\n그는 공기색, 단풍색, 홍시색 등 우리 삶 속에 존재하는 것들로 색을 표현했습니다.\n그리고, 서양의 모노크롬과 한국의 단색화에 대해 그는 이렇게 설명합니다.\n`서양의 모노크롬은 하나의 색을 표현하여 차가운 느낌이 강한 반면, 한국의 단색화는 색들이 겹겹이 쌓여 하나의 색이라 말할 수 없는 오묘한 빛깔을 자아낸다.`\n멀리서 바라보면 담백한 선의 반복이지만, 가까이 들여다보면 그 안에서 깊은 호흡과 인내의 시간이 느껴집니다."],
    ["2025-12-27", "빨래하는 여인들", "100여년 전 강가의 빨래터는 동서양을 막론하고 삶의 터전이자 여성들의 공동체 공간이었습니다.\n1888년, 아를에서 만난 고흐와 고갱은 강가에서 빨래하는 여인들의 모습을 그렸답니다.\n고갱은 엎드려 빨래하는 아낙들의 다양한 자세를 원근감과 율동감있게 표현했고, 고흐는 보색을 사용하여 시각적으로 강렬한 구성을 만들어냈죠.\n발레리나를 많이 그리던 드가는 반복적이고 리드미컬한 여성의 움직임에 매료되어 다림질하는 여성을 많이 그렸습니다.\n강에서 삼삼오오 모여 빨래하는 유럽 여성과 달리, 핀란드와 노르웨이 북유럽 여성들은 얼음구멍을 통해서 빨래를 했군요.\n조선 정조 때에 김홍도가 그린 `빨래터`에는 노동의 묘사를 넘어 생동감 넘치는 인물표현과 해학과 역동성이 담겨져 있습니다. \n1950년대 박수근이 그린, 거칠고 투박한 질감의 `빨래터`에는 평범한 일상의 풍경 속에서 삶의 무게와 여성의 단단한 의지가 느껴지는군요. "],
    ["2025-12-28", "마티스의 댄스", "마티스 (1869~1954)'의 대표작 `댄스 DANCE II`는 세가지 색깔만 가지고 조화를 이뤘습니다. \n파란색은 하늘을, 빨간색은 원시적 형태의 인간을, 초록색은 땅을 의미하죠.\n이 작품은 원래 러시아의 직물상인 시츄킨이 의뢰한 작품이며, 마티스는 '춤과 음악'이란 주제로, 1910년에 `Music`과 `Dance II` 두 작품 셋트를 완성했답니다.\n`Dance I`은 조금 다른 색상으로 그렸으며, 이 작품은 18세기 화가 '윌리엄 브레이크'가 그린 `요정 춤을 추는 오베론...` 에서 영감을 얻었죠. \n1906년에 처음 `Joy of Life`에 조그맣게 넣었고, `Dance II`의 반응이 좋아 훗날 판화로도, 종이 오리기 작품으로도 제작되었답니다.\n강렬한 원색과 리드미컬한 움직임의 `Dance`는, 피카소, 데이비드 호크니, 키스 해링, 발레단 등 많은 예술가들이 오마주하여 새롭게 탄생하기도 했습니다."],
    ["2025-12-29", "Manet (1832~1883)의 정물화와 인물화", "인상주의의 아버지'라 불린, '마네'는 50세를 겨우 넘길 정도로 단명했습니다.\n류머티즘 때문에 말년엔 아예 외출할 수도 없었죠.\n그래서 거의 정물화를 그리거나, 스튜디오를 찾아온 여성들의 초상화를 그렸답니다.\n이즈음 `아스파라거스` 그림을 800프랑에 팔았는데, 작품이 맘에 들었던 의뢰인은 무려 1000프랑을 보냈답니다.\n엄청 고마웠던 마네는 `아스파라거스`를 하나 더 그려서 보냈죠. '먼저 보내드린 다발에서 한송이가 빠졌네요'라는 메모와 함께. ㅎㅎ\n말년의 '마네'가 정원의 꽃을 꺾어다 그린 정물화는 간결함을 살렸으며, 인물화는 모델의 개성과 특징보다는 아름다움과 우아함을 최대한 강조했답니다."],
    ["2025-12-30", "Monet (1840~1926)", "`모네의 수련 睡蓮`\n파리 오랑주리 미술관에는 모네가 말년에 그린 `수련` 작품 8점이 타원형 전시실의 벽을 뒤덮고 있답니다.\n작품의 높이는 모두 2m로 동일하지만, 폭은 6~17m로 엄청나게 긴 작품입니다.\n1차대전이 끝난 직후, 모네는 평화의 의미를 담아 작품 일부를 기증했으며, 미술관은 모네의 요청에 따라 천장에 창을 만들어 자연광으로 작품을 감상할 수 있도록 지어졌죠.\n모네는 말년 30년 동안 `수련`을 250점 넘게 그렸습니다.\n초기에는 지베르니의 정원과 다리를 담아 전통적인 풍경 구도의 수련을 그렸지만, 점차 수평선이 사라지고 물 위에 반사된 이미지들은 흐릿하면서 평온하게 추상적인 수련으로 변모합니다.\n그러다가 끝없이 펼쳐지는 환상의 수련을 만들기 위해 기다란 대형 작품을 그렸죠.\n이 수련들은 각각 다른 계절, 다른 날씨, 다른 시간대를 담고있지만 서로 통하고 있답니다. "],
    ["2025-12-31", "Leonard da Vinci (1452~1519)", "이탈리아 법률가의 혼외자로 태어난 '레오나르도 다 빈치'는 르네상스가 낳은 최고의 천재입니다.\n서자로 태어났기에 그는 직업에 큰 기대를 받지 않았으며, 다행히도 자유롭게 예술 분야에 뛰어들 수 있었죠.\n회화 외에도 건축, 수학, 과학, 의학, 지리학 등 모든 분야에 관심이 많았던 그는, 자기 눈으로 확인한 것 외에는 아무 것도 믿으려 하지 않았으며, 직접 연구한 모든 지식을 미술에 활용하였답니다.\n치밀한 노력파였던 그는 모든 경험과 상상을 약 13,000페이지에 기록했지만, 지금은 절반 정도의 '다빈치 노트'가 전해지고 있습니다.\n반면 그가 완성한 회화 작품은 불과 20점 정도인데, 엄청난 완벽주의자였기에 미완성 작품들이 많답니다.\n보통의 포스터보다 조금 작은 크기의 `모나리자` 역시 16년 동안이나 그렸지만, 그가 죽을 때까지 모나리자는 미완성이었습니다."],
    ["2026-01-01", "새해가 밝았습니다.", "동서양 화가들이 그린 일출 그림으로 새해의 밝은 기운을 전해드립니다.\n'겸제 정선'이 영조 17년 (1741년)에 그린 `목멱조돈(木覓朝暾)`은 목멱산, 즉 남산의 해돋이 풍경을 그린 것입니다.\n'모네'는 `일출`이라는 제목 앞에 `인상`이란 단어를 덧붙였는데, `Impression-Sunrise` 이 작품으로 [인상주의]가 시작되었답니다.\n'고흐'도 요양원 병실의 창 밖으로 보이는 `밀밭의 일출`을 장엄하게 그렸죠.\n한국 추상미술의 거장 '유영국' 화백은 산 위로 뜨는 해를 기하학적으로 묘사했답니다.\n'터너'와 '프리드리히', 뭉크', '달리', '호안 미로'의 초현실적인 작품까지 다양한 해를 만나보세요."],
    ["2026-01-02", "마티스와 금붕어", "강렬한 원색의 화가 마티스 (1869~1954)는 1912년 무렵에 금붕어를 많이 그렸습니다.\n당시 모로코를 여행한 마티스는, 물담배 피우며 어항 속 금붕어를 몇시간씩 바라보는 모로코인들에 완전 매료되었답니다. \n그들은 그렇게 명상도 하고 마음의 평정을 찾는다고 하네요.\n마티스에게 금붕어는 우아한 움직임으로 마음에 고요를 주는, 일종의 낙원이거나 안락의자같은 존재랍니다.\n금붕어의 오렌지색은 어항 주변의 분홍색과 초록색, 혹은 '색종이 오리기 (Cut-Outs)'의 파란색과 대비되면서 더욱 선명한 오렌지색 효과를 내고 있습니다.\n행운과 부를 상징하고, 세가지 소원을 이루어준다는 '금붕어'를 감상하며, 새해 복 많이 받으세요."],
    ["2026-01-03", "Gabriele Münter (1877~1962)", "베를린에서 태어난 '가브리엘 뮌터'는 24살이던 1901년, 뮌헨의 미술학교에서 '칸딘스키'를 처음 만났습니다.\n하지만 그는 이미 러시아에서 결혼한 유부남. 그래도 그들은 바이에른의 작은 마을 '무르나우 Murnau'에서 함께 살기 시작했습니다. \n미술의 철학적인 면을 강조하고, 유럽과 아프리카를 여행하며 창작활동도 함께 했죠.\n몇 년 후 칸딘스키는 부인과 이혼했으나, 1914년 시민권 문제로 러시아로 귀국합니다. 그리고 모스크바에서 장군의 딸과 몰래 결혼한답니다.\n뮌터는 칸딘스키의 새로운 결혼 소식을 4년 후 변호사를 통해 들었죠. 무르나우에 보관중인 자기 작품을 보내달라는 통보와 함께.  \n뮌터는 일부 작품을 보내지 않는 걸로 소심한 복수를 합니다. 그리고 그 작품들은 미술관에다 기증하죠. \n그녀가 해마다 만든 새해 연하장과 그녀가 그린 무르나우 마을의 풍경을 감상하세요."],
    ["2026-01-04", "Simon Beck (1958~ )", "영국 옥스포드대학에서 토목공학을 전공한 '사이몬 벡'은 세계 최초의 '스노우 아티스트'입니다.\n지도 제작자로 일하다가, 17년 전부터는 눈 위에다 발자국으로 기하학적인 패턴을 만들고 있죠. \n아예 알프스로 이사를 해서 매년 약 30작품 정도씩을 만들고 있답니다.\n눈 덮힌 알프스에서 이색적인 패턴을 만들기 위해, 작가는 설피(Snow Shoes) 신고 나침반 들고 일정한 보폭으로 하루 4~12시간씩 걷는다고 합니다.\n레인지로버 50주년 때는 차량 4대와 함께 얼음호수 위에 직경 260m짜리 대형 이미지를 만들기도 했으며, 때론 바닷가 모래사장에서도 작품 활동을 합니다.\n지금까지 그는 약 500개 가까운 눈그림과 200개의 모래그림을 제작했으며, 목표했던 1000개의 작품을 채우기 위해 오늘도 쉬지 않고 걷고 있을 겁니다."],
    ["2026-01-05", "Gary Bunt (1957~ )", "독학으로 그림을 공부한 '게리 번트'는 영국의 시골과 바닷마을 풍경을 많이 그립니다.\n20~30대 때에 시도 쓰고 록밴드에서 기타도 치고, 술과 마약에 빠져있다가 정신쇠약증과 암에 걸리는 바람에 모두 끊고 그림을 시작했다고 합니다. \n그림을 그리며 고통에서 벗어나 자신을 다시 찾고, 암도 극복했죠.\n단순하고 투박한 터치이지만 그의 그림에는 유머도 있고, 힐링의 메시지도 담겨 있습니다.\n그림 속 주인공은 어딘가 외로워보이지만 그래도 강아지가 늘 평온하고 따듯하게 다독여주고 있네요.\n그의 작품 중에서 겨울 풍경 등을 감상해보세요."],
    ["2026-01-06", "모네의 겨울 이야기", "자연의 빛을 중요하게 생각한 '모네 Monet (1840~1926)'는, 야외에서 눈 내리는 풍경도 많이 그렸답니다.\n모네 이전 시대에는 종교화라든지 실내에서 그림을 그리던 시절이라 눈 내리는 풍경이 거의 없었는데, 19세기 인상주의 화가들에게는 '눈'이 매우 새롭고 친숙한 소재였죠.\n모네도 겨울 풍경을 140점이나 그렸답니다.\n모네의 겨울 풍경 중 널리 알려진 작품은 `까치`. \n노르망디 지방에서 그린 작품인데, 폭설로 수북하게 쌓인 눈 위로 아침 햇살이 들고, 엉성한 나무 대문에 앉아있는 까치 한 마리가 겨울 이야기를 들려주고 있네요.\n다양한 종류의 흰색으로 뒤덮인 모네의 겨울 풍경은 그가 살았던 아르장퇴유와 지베르니의 모습이 많습니다.\n1895년엔 아들을 만나러 노르웨이로 갔는데, 그곳에선 프랑스와 다른 빛깔의 북유럽 설경을 캔버스에 담았답니다.\n그림마다 각기 다른 느낌의 차가운 공기와 겨울의 빛이 전해지네요."],
    ["2026-01-07", "Gustav Klimt(1862~1918)", "화려한 금빛 장식의 `키스`로 기억되는 '클림트'는 풍경화도 많이 그렸습니다.\n그의 정신적 반려자였던 '에밀리 플뢰게 (클림트 동생의 처제)' 가족들과 함께 매년 여름에 '아터호수 Attersee'로 여행을 갔었는데, 거기서 그린 작품들이 많답니다.\n특이한 점은 모든 풍경화는 가로 세로 110cm의 정사각형으로 그려, 그의 트레이드 마크가 되었죠.\n수없이 많은 색깔들이 별처럼 반짝거리는 클림트의 풍경화에는 삶의 기쁨이 담겨있는 듯합니다."],
    ["2026-01-08", "Gustaf Fjaestad (1868~1948)", "차가운 추위가 아름답게 보이는 작품, 스웨덴 화가 '구스타프 피예스타드'의 겨울 설경을 전합니다.\n때묻지 않은 하안 숲, 반짝이는 호수는 그의 시그니처 테마입니다. \n작가는 새하얗게 빛나는 자연의 순간을 최대한 살리기 위해, 빛에 민감한 물질을 캔버스에 먼저 바르고, 그 위에다 그림을 그렸다고 합니다.\n겨울 풍경의 대가답게 햇빛 비치는 모습이 환상적이랍니다.\n그는 풍경화 외에도 타피스트리와 소파 가구 디자인 등에도 뛰어난 재능을 보인 작가입니다.\nIKEA의 화가 '칼 라르손'과 함께 스웨덴 국립박물관의 벽화를 완성하기도 했답니다."],
    ["2026-01-09", "Albert Bertelsen (1921~2019)", "덴마크 화가 '알베르트 베르텔센 '은 지구의 정원이라 불리는 '페로 섬'을 드라마틱하게 그렸습니다.\n북쪽에 떠있는 페로 제도 Faroe Islands는, 18개의 크고 작은 섬들에 나무는 한 그루도 없이 온통 초록색 잔디로 덮인 구릉지대입니다. \n깎아지든 듯한 절벽, 길고 어두운 피요르드 등 지구상에서 가장 아름다운 섬을, 화가는 단순하면서도 소박하게 표현했습니다.\n직업학교를 졸업하고 수십년간 간판을 그리며 페로 섬 풍경과 인물화를 취미로 그렸는데, 아내가 전시회를 열어주어 전업화가가 되었죠.\n어릴 적에 만난 사람들을 어린아이의 시각으로 유머러스하게 표현한 것이 특징입니다."],
    ["2026-01-10", "Mary Scrimger (1948~ )", "미국의 '메리 스크림저'는 대학에서 미술을 공부한후, 잡지사의 아트 디렉터 및 의류 디자인 일을 했습니다.\n그녀는 세상을 여행하면서 본 것들과 아이들에 대한 사랑을 이미지로 담아 세상에 보여준다고 합니다.\n겨울철 스위스 수도원에서 만난 신부님들은, 그녀에게 유머와 아이디어의 영감을 주기도 했죠.\n그녀 작품의 키워드는 겨울, 수도원의 사제들, 스키, 새, 동물, 비행기 등입니다. \n특히 발명가인 아버지와 레오나르도 다빈치에게서 많은 영향을 받는다고 하네요.\n밝고 선명한 색상과 함께, 스키 타는 신부님과 수녀님들이 친근하게 느껴지는 그림들입니다."],
    ["2026-01-11", "김환기 (1913~1974)", "우리나라 현대미술을 대표하는 화가입니다.\n광복 이후엔 달과 산과 구름 등 한국적인 정서를 추구했으며, 파리 유학 시절엔 항아리와 달을 주로 그렸답니다.\n그가 파리로 가는데엔, 부인 김향안의 공이 컸습니다. \n시인 이상의 미망인이었던 변동림은, 돌싱 김환기와 결혼 후 이름도 김향안(김환기의 아호 鄕岸)으로 바꾸어 내조의 여왕으로 살았습니다.\n김환기는 미국으로 건너가서 점과 선이 무수히 반복되는 우주적인 질서와 화음의 추상화를 그렸습니다.\n그 즈음에 친구 김광섭 시인의 타계 소식을 듣고, 그의 시와 같은 제목의 그림을 그리죠.\n'저렇게 많은 별 중에서 별 하나가 나를 내려다본다\n . . . 이렇게 정다운 너 하나 나 하나는 어디서 무엇이 되어 다시 만나랴'"],
    ["2026-01-12", "Suzanne Valadon (1865~1938)", "몽마르트의 뮤즈, '수잔 발라동'의 생애는 그야말로 드라마입니다. \n출생부터 불행했던 그녀는 서커스단에서 공중그네를 타다가 떨어진 후, 몽마르트에서 모델이 되었습니다. \n그녀를 많이 그린 화가는 '르누아르'와 '로트렉'. '모딜리아니'는 역시나 목이 긴 스타일로 수잔을 그렸습니다.\n수잔은 자신의 내면까지 다독여주는 '로트렉'에게 청혼하지만, 독신주의자인 로트렉은 거절하죠. \n음악가 '에릭 사티'는 일생 유일한 사랑이었던 '수잔'을 위해 `Je Te Veux (난 널 원해)`를 작곡했습니다. \n많은 화가들의 모델이었던 수잔은 어깨 너머로 배운 실력으로 그림을 그리기 시작합니다.\n수잔이 그린 첫작품도 '에릭 사티'였죠."],
    ["2026-01-13", "ulian Opie (1958~", "화가이자 설치미술가인 영국의 '줄리안 오피'는 `걷는 사람들`을 그립니다.\n몇 년 전엔 서울에서 직접 작업하여 `신사동 사람들`과 `빗속의 사당동 사람들`을 전시한 적도 있죠.\n그는 사진과 영상 이미지를 단순화시킨 다음, 몇 개의 선과 모양만으로 인물 형상을 그립니다.\n현대인의 익명성을 나타냄과 동시에, 경쾌하고 친숙한 이 시대의 팝 아이콘이 되고 있습니다.\n동그라미만으로 얼굴이 묘사된 인물들은 당당하고, 대담합니다.\n그리고, `걷는 사람들`은 최근 들어 경쾌하게 셔플댄스를 춤춘답니다."],
    ["2026-01-14", "Frederic Edwin Church (1826~1900)", "프레데릭 에드윈 처치'는 미국의 유명한 낭만주의 풍경화가입니다.\n그는 거대한 빙산과 북극의 오로라, 분화하는 화산, 열대 우림, 쏟아져내리는 나이아가라 폭포 등 경이로운 자연을 주제로 많은 작품을 남겼습니다.\n북극 탐험을 위한 배를 빌려 타고 북대서양을 지나 그린란드까지 가서, 빙산을 그리기도 했죠.\n사람의 손길이 닿지않아 감추어진 자연의 빛과 색을 찾아내어 낭만적인 모습으로 묘사한 그의 작품들은, 장엄한 자연 다큐멘터리의 감동을 전해준 그림이었습니다. "],
    ["2026-01-15", "Christophe Jacrot (1960~ )", "프랑스 파리에 살고 있는 '크리스토프 자크로'는, 젊은 시절 단편영화를 제작하며 주목을 받았으나 지금은 사진작가로 활동하고 있습니다.\n파리의 화창한 관광홍보 사진을 의뢰받았지만 비는 연일 퍼붓고. . , 결국 그는 악천후 속에서도 멋진 이미지를 포착하였고, 'Paris in the Rain' 시리즈 작품으로 좋은 반응을 얻었습니다.\n이후 그는 비가 온다든지, 안개가 끼었다든지, 폭설이 내리는 등 극도로 나쁜 날씨 속에서 풍경사진을 찍는 '악천후 전문작가'가 되었습니다.\n특히 눈 속에서 찍은 그의 작품에서는 빛의 뉘앙스와 극적인 긴장감, 그리고 차가운 공기가 느껴집니다.\n아이슬란드와 페로제도, 알프스, 시베리아의 북쪽 도시 등을 찾아다니며 설경을 렌즈에 담고 있지만, 지구 온난화로 인해 점점 더 겨울다운 겨울풍경을 찾기가 어렵다고 하네요."],
    ["2026-01-16", "Walasse Ting (1929~2010)", "중국에 우시에서 태어나 상하이에서 공부하고, 파리에서 활동한 작가, '왈라스 팅 丁雄泉'의 화려한 작품입니다.\n작가는 꽃, 새, 고양이, 여자누드 등을 소재로 한 작품을 많이 남겼는데 붉고 화려한 형광의 색감이 특징입니다.\n서른살 무렵에 뉴욕으로 이주했는데, '꽃을 훔친 화가 採花大盗'라는 별명을 가지고 있죠.\n당시 뉴욕에 유행하던 팝아트와 추상적인 표현의 영향도 받았습니다.\n서양미술의 색감과 동양미술의 붓놀림이 접목된, 특유의 화법이 느껴지는 작품입니다."],
    ["2026-01-17", "Anna Ancher (1859~1935)", "덴마크의 북쪽 땅끝에 있는 어촌마을 '스카겐 Skagen'. \n150년 전, 이곳엔 북유럽 화가들이 모여서 그림을 그리던 여관이 있었죠. \n'크리스티안 크로그'와 '크뢰이어' 부부 등이 해마다 이곳을 찾아오던 `스카겐 화가`들입니다.\n그 여관집 딸 '아나 안셰르' 는 스카겐에서 나고 자라며 자연스레 붓을 잡게 되었고, 스카겐 동료 화가 '미카엘'과 결혼했습니다. \n이들 부부는 덴마크 1000크로네 (옛날 지폐)의 인물이 될만큼 대표적인 예술가였으며, 그들의 딸 '헬가' 역시 화가가 되었답니다.\n'아나 안셰르'는 가족이나 실내풍경을 많이 그렸으며, 빛과 색상 표현이 매우 뛰어납니다. \n특히 어머니가 머물던 푸른색 방은 그녀 작품들 중 압권이죠.\n북유럽의 화가들이 모여들던 스카겐 예술인 마을의 바로 그 여관은, 이제 미술관으로 바뀌어 전세계의 방문객들을 맞고 있습니다."],
    ["2026-01-18", "겸재 정선의 '한양진경'", "조선 최고의 화가 중 한사람인 겸재 정선 (1676~1759)은, 한양의 산과 강을 많은 산수화로 남겼습니다.\n그는 우리 국토의 자연을 소재로 그 아름다움을 그린, '진경산수화 (眞景山水畵)'의 창시자이죠.\n당시의 지식인들은 우리 조선의 문화를 스스로 긍정적으로 보고, 예술창작에도 자긍심을 갖던 시기였습니다.\n1741년 이슬비 내리던 봄날, 겸재는 북악산 기슭에 올라, 18만명이 살던 서울 장안의 풍경을 환상적인 모습으로 그렸답니다. \n`장안연우 長安烟雨` 작품 속에서 남산 뒷쪽으로 관악산 우면산 청계산이 아련히 이어지고 있네요.\n60대의 겸재는 양천현령 (지금의 강서구청장)으로 재직했는데, 이 당시에 그린 한강 주변의 풍경은 '양천팔경' '경교명승첩' 등으로 남아있답니다.\n인왕산 골짜기와 세검정, 선유도, 압구정, 동대문, 광나루 등 300년 전 서울의 모습을 겸재의 '진경산수화'로 감상하세요."],
    ["2026-01-19", "Rembrandt (1606~1669)", "바로크 시대에 활동한 '렘브란트'는, 네덜란드에 예술의 황금시대를 불러온 '빛의 화가'입니다.\n그가 표현한 작품 속 빛에는 감정적인 깊이와 질감이 담겨 있습니다.\n18살 때는 인간의 시각, 청각, 후각 등 `오감 (Senses)`을 주제로 시리즈 작품을 그렸는데, 얼굴을 잔뜩 찌푸린 작품 `이석증 수술 (Stone Operation)`은 촉감을 표현한 재미난 작품입니다.\n'렘브란트'는 특히 인물 묘사에 깊은 통찰력이 있어, 그냥 사람만 표현하는 것이 아니라 인간의 감정과 행동심리까지 담아내는 탁월한 능력을 갖추었답니다. \n초상화의 전문가답게 `자화상`은 40점 넘게 그렸죠. \n그의 대표작은 시민 민병대 18명의 그룹 초상화를 그린 작품, `야간 순찰`. 원래는 가로 5m 정도의 대작인데, 민병대 본부의 전시 벽면에 맞추어 일부를 잘라냈다고 합니다."],
    ["2026-01-20", "Akseli Gallen-Kallela (1865~1931)", "악셀리 갈렌 칼레라'는 조국 핀란드가 러시아의 지배를 받고있던 시절, 신화 이야기라든지 문화적 정체성을 작품에 담아 표현한 화가입니다.\n그가 자주 소재로 다루었던 `케이텔레 Keitele 호수`의 풍경도 유독 호수의 물결을 지그재그 패턴으로 화면 가득히 채웠는데, 이는 건국 신화 속 영웅이 노를 저어 건너간 흔적을 담은 것이랍니다.\n하루에 수십킬로씩 자전거나 스키를 타고 다니면서 핀란드의 아름다운 자연과 민족성, 그리고 예술적 영감을 찾아다닌 열정의 예술가입니다.\n나이 오십에 들어서도 아들과 함께 핀란드 독립을 위한 전쟁에 참전하여 군복을 디자인하기도 했답니다.\n그는 핀란드 외에도 파리와 케냐 미국 등으로 여행하며, 사실주의와 상징주의 스타일의 작품을 많이 남겼습니다."],
    ["2026-01-21", "Birge Harrison (1854~1929)", "프랑스로 유학을 간 '버지 해리슨'은 미국인으로선 처음으로, 미술인들이 꿈꾸던 파리살롱전에 입선한 작가입니다.\n인상파의 영향을 받기는 했지만, 색채는 화려하지 않고 절제되어 있습니다.\n그래서 더더욱 고요하고 맑은 공기가 느껴집니다.\n그는 유난히 겨울 풍경을 많이 그렸는데, 흐릿하게 눈 덮이고 안개 낀 듯한 풍경은 몽환적인 분위기를 줍니다.\n온세상이 흰 눈에 덮여도, 석양의 햇살을 받은 지붕과 멀리서 조그맣게 불 밝힌 창, 겨울밤의 달빛에서는 포근함이 느껴지네요."],
    ["2026-01-23", "Claude Monet (1840~1926)", "모네는 `파라솔을 든 여인`을 모두 3점 그렸습니다.\n처음엔 부인 '카미유'와 아들을 그렸으며, 카미유가 병으로 세상을 떠난 후 재혼한 여자가 데려온 의붓 딸 '수잔'을 모델로 두 점 더 그렸답니다.\n그림 속 카미유와는 달리, 10년 후에 그린 수잔의 얼굴에는 눈코입이 정확히 표현되어 있지 않은데, 바람을 표현한 것이라고 하네요. \n젊고 가난한 시절, 실제 인물 크기의 대작 `풀밭 위의 점심식사`를 출품했으나 낙선하죠. \n워낙 커서 둘둘 말아 보관하다가 곰팡이 때문에 나눠져버린 이 작품은, 파리 오르세미술관에 마네의 같은 제목 작품과 마주보며 걸려 있답니다.\n`인상-일출 Impression-Sunrise`은 '인상주의' 화풍의 첫작품으로 꼽히는데, 당시 어떤 평론가가 ‘본질 없이 흐릿한 인상만 남긴다’는 비아냥에서 ‘인상주의’라는 용어가 탄생했답니다."],
    ["2026-01-24", "Etretat 에트르타", "“에트르타”는 프랑스 북부 노르망디에 있는 작은 마을입니다. \n“절벽은 여기저기 구멍이 뚫려 커다란 천연의 아치가 만들어져 있고, 그 아래로 파도가 몰려와 철썩거리고 있었소. ... 모든 것이 그저 경이로울 따름이었소” - Victor HUGO\n레 미제라블의 작가, 빅토르 위고는 에트르타를 ‘거대한 건축물’이라 표현하며, 직접 스케치도 했습니다.\n모파상이 이름 붙였다는 '코끼리 바위'가 있고, 앙드레 지드는 여기서 결혼식을 올렸습니다. \n오펜바흐, 뒤마, 베케트 등 많은 예술가들이 이곳에서 영감을 받았고, 모네는 시간과 날씨에 따라 변화무쌍한 모습의 `에트르타`를 50점 넘게 그렸습니다. \n마티스, 쿠르베, 부댕 등 많은 화가들이 각자의 개성으로 표현한 ‘에트르타’를 감상하세요."],
    ["2026-01-25", "김현정 (1988~ )", "한국화의 아이돌' 김현정 작가는 현대 여성의 가치관에 풍자와 해학을 담은 작품으로 큰 주목을 받고 있습니다.\n그림 속 주인공 이름은 '내숭녀'. \n`내숭녀는 왜 늘 한복을 입죠?`\n`한복은 세상에서 가장 고상한 옷이자 비밀스런 옷이라서요!`\n하지만 전혀 고상하지 않은 행동을 하는 내숭녀는, 발칙하면서 웃음을 자아냅니다. \n양은냄비 뚜껑에 라면을 먹으면서도, 시선은 명품가방에 머물러 있죠. \n신데렐라 유리구두로 `월척`을 낚으려 하고, 사우나에서 `비너스의 탄생`을 꿈꾸는 내숭녀. (방긋)\n누드로 먼저 그려진 내숭녀는 염색된 한지의 콜라쥬로 저고리를 입고, 수묵담채의 치맛자락을 걸치는 씨스루의 실루엣 패션이 특징입니다.\n항아리처럼 넓게 펼쳐진 치마폭과 은근 비치는 내숭녀의 모습이 수줍지만 솔직해 보이네요.\n귀여우면서도 당돌한 `내숭녀`는 중고등학교 교과서에도 실렸답니다."],
    ["2026-01-26", "샤갈 Marc Chagall (1887~1985)", "소련(현 벨라루스) 출신의 '샤갈'은 미국과 프랑스로 두번이나 망명하며 100세 가까이 장수했습니다. \n어린 시절의 여친 '벨라'와 결혼했는데, 그림 속에서도 행복한 모습으로 자주 등장합니다. 중력을 벗어나 붕 떠오르는 연인들처럼 샤갈은 사랑을 신화적으로 표현했답니다. \n샤갈의 작품 `나와 마을`을 본 시인 김춘수는 '샤갈의 마을에는 삼월에 눈이 온다...'라고 시를 쓰기도 했습니다. \n'색채의 마술사'라 불리운 샤갈은 회화 외에 판화, 도자기 작품도 많으며, 무대 공연에도 참여했습니다. \n발레 `ALEKO`, 스트라빈스키의 `불새` 등의 무대막을 제작하였고, MET오페라의 `마술피리` 제작에도 참여했답니다."],
    ["2026-01-27", "라파엘로 (1483~1520)", "이탈리아 르네상스의 3대 화가 (다 빈치, 미켈란젤로, 라파엘로) 중 막내인, '라파엘로'는 바티칸궁전의 벽화 `아테네 학당`에다 54명의 철학자를 담았습니다. \n플라톤, 아리스토텔레스, 피타고라스 등 기라성같은 학자들 틈에다 '다 빈치'와 '미켈란젤로'를 교묘히 그려넣었답니다. 뿐만 아니라 오른쪽 구석에는 자기 자신과, 심지어 애인까지도~\n성모(마돈나) 그림을 많이 남겼는데, `시스틴의 성모` 그림 아래에 있는 꼬마천사는 지금 커피 모델로 활동중이랍니다.\n또한 라파엘로는 자유분방한 연애를 즐겼습니다.\n약혼녀도 있었지만, `빵집 딸내미 (La Fornarina)` 와의 연애에 열중했죠. \n그림 속 '빵녀'는 라파엘로 이름의 팔찌를 하고 있을 뿐만 아니라, `베일을 쓴 여인`에도 등장하고, `시스틴의 성모` 역시 그녀의 모습입니다.\n'다 빈치'를 예술적으로 존경하여, `모나리자`를 여러가지로 따라 그렸답니다."],
    ["2026-01-28", "Jose Basso (1949~ )", "칠레의 화가 '호세 바쏘'가 그리는 풍경은 고요하면서도 강렬합니다.\n그림 속에 아무 것도 없는 듯하지만 모든 것이 충만한 풍경이네요. \n지평선 위에 집 하나, 나무 한 그루, 그리고 하늘과 달과 별.\n우아하게 단순해진 풍경은 시선을 쉬게 하고, 대담하게 대조되는 라벤더라든지 민트 등의 색조는 그 시간 그 장소의 공기와 빛의 감정을 담고 있습니다.\n같은 장소, 같은 위치에서 바라보는 풍경이지만 계절에 따라, 시간에 따라 전혀 다른 느낌의 풍경입니다. \n지평선으로 나누어진 두 세계의 공간 분할, 섬세한 붓놀림, 그리고 대담한 색채 대비가 돋보이는 작품들입니다.\n지구 반대편 남미 칠레의 어느 벌판, 여기엔 지금 소리없이 사르르 밤이 내리고 있습니다."],
    ["2026-01-29", "Bill Jacklin (1943~ )", "빌 잭린'이 런던에서 살 때는 추상화와 정물화, 실내 풍경들을 그렸습니다.\n그러나 1985년 뉴욕으로 이사온 이후에는 그림의 주제가 크게 변했답니다. \n끊임없이 새로운 사람들과 만나는 뉴요커, 그리고 빠르게 변하는 뉴욕의 빛을 캔버스에다 담았습니다.\n특히 많은 사람들이 빠른 속도로 같은 방향을 돌고있는 `스케이터`들을 소재로, 도시의 초상화를 많이 그렸답니다.\n혼란스럽기도 하면서 질서가 잡혀있습니다.\n그림 속 인물의 행동은 열정적이지만 전체적인 색채는 차분합니다.\n유동적인 군중들은 추상적이며, 기하학적 패턴을 가지고 있죠. 그리고 리듬과 원심력을 갖고 달려갑니다."],
    ["2026-01-30", "일리야 레핀 Ilya Repin (1844~1930)", "우크라이나에서 태어난 러시아 화가 '레핀'은 러시아의 역사와 삷을 긴장감 있게 그렸으며, 인물의 심리묘사가 탁월합니다.\n`볼가강의 배 끄는 인부들`에선 절망과 강인함을 각각 인물의 눈빛에다 표현했습니다.\n`아무도 기다리지 않았다`는 유배지에서 돌아온 혁명가와 그를 보고 놀란 가족들간의 긴장감을 날카롭게 표현했죠.\n국비장학생으로 떠난 파리 유학 시절, 수많은 스케치를 거쳐 명작 `파리의 카페`를 완성했으며, 러시아로 돌아온 후 문학가와 음악가들과 많은 교류를 가졌습니다. \n대문호 '톨스토이'와는 30년동안 가까이 지내며, 초상화 외에도 `쟁기질하는... 글 쓰는... 맨발의 톨스토이` 등을 그렸습니다.\n'림스키 코르사코프', '글린카', 그리고 세상 떠나기 직전의 '무소르그스키' 등 많은 음악가들의 초상을 남겼습니다."],
    ["2026-01-31", "Pekka Halonen (1865~1933)", "핀란드 라플란드에서 농부의 아들로 자란 '페카 할로넨'은 사실주의 스타일로 풍경과 인물들을 그린 화가입니다.\n아마추어 미술가이기도 했던 아버지가 이웃 마을 교회의 장식 벽화를 그릴 때마다 따라다니며 그림에 입문했답니다.\n프랑스 유학을 다녀온 후에는 단순한 구성과 절제된 색상 스케일로 자신의 스타일을 구축했죠.\n특히 눈 덮힌 겨울 풍경이라든지 고요한 호숫가, 사우나 등 핀란드의 정서를 담은 작품들이 많습니다"],
    ["2026-02-01", "고흐 vs 밀레", "고흐 (1853~1890)'는 '밀레 (1814~1875)'에게 배우지도 않았고 만난 적도 없지만, 고흐의 진정한 스승은 밀레였습니다.  \n \n20대 후반 무렵, 밀레의 그림에 크게 감동받고, 농부들의 모습이 좋아서 많이 따라 그렸죠. \n네덜란드에서부터 잊은 적 없던 노동의 신성함을 밀레의 소재을 빌어 표현했지만, 분위기는 사뭇 다릅니다.  \n \n밀레의 그림에 고흐 자신의 스타일과 개성을 담았습니다. \n하지만 당시 워낙 유명했던 밀레의 원작은 그리자마자 미국으로 팔려갔기 때문에, 열살도 채 안된 고흐가 밀레의 작품을 볼 기회는 전혀 없었답니다. \n다행히 밀레 전문가가 판화로 만든 자료가 있어, 그걸 보고 그렸습니다.  \n모델 구하기 힘들었던 고흐에겐, 판화도 매우 훌륭한 소재가 된 셈이었죠. \n \n`만종`과 `이삭줍기` 등 밀레를 비롯하여 다른 화가들의 작품을 고흐의 그림과 함께 비교감상해보세요. "],
    ["2026-02-02", "Egon Schiele (1890~1918)", "28세로 짧은 생을 마감한 오스트리아 '에곤 쉴레'의 드로잉에는 '불안한 긴장감'이 깔려있습니다.\n'클림트'에게 멘토링을 받으며, 두 사람은 평생 우정을 나누었습니다.\n작품 `추기경과 수녀`는 클림트의 `키스`와 닮았는데, 멘토에 대한 오마쥬라고 합니다.\n그들은 모델까지도 나누었습니다. 그림 속 '발리 노이칠'은 쉴레의 뮤즈이자, 클림트의 정부였다는 얘기도 있었답니다.\n뮤즈와의 관계는 쉴레가 `줄무늬 옷을 입은 에디트`와 결혼하며 끝이 납니다.\n쉴레는 아내 에디트를 모델로 작업했지만 늘 꾸부정한 자세가 맘에 걸렸답니다. \n마침내 늘씬하고 감성적인 처제에게 요청을 했고, 자매를 모델로 하여 `껴안은 두 여자`라는 작품도 그렸죠.\n빠른 드로잉으로 요염한 자세를 많이 그린 쉴레는, 도발적인 작품 외에도 뒤틀린 듯한 초상화와 풍경 등 3천여점의 드로잉을 남겼습니다."],
    ["2026-02-03", "Sabra Field (1935~ )", "미국의 판화가 '사브라 필드'는 고대 목판술을 공부했습니다.\n나무판에다 목가적인 느낌을 담아 계절의 화려함과 아름다움을 새긴답니다.\n그녀가 수작업으로 프린트한 목판화에는 부드러운 곡선과 사선이 기하학적 비율로 편안함을 전해주며, 화려하고 선명한 색상의 잉크가 종이 위에서 조화를 이루고 있습니다.\n그녀가 나무판에다 섬세하게 새겨서 찍어낸 풍경들은 조용한 겨울동화입니다."],
    ["2026-02-04", "Oamul Lu (1988~ )", "중국의 젊은 청년 '오아물 (본명: 卤猫 Lumao)'은 자연과 인물이 조화롭게 어우러진 따뜻한 그림을 그리고 있습니다. \n중국 남쪽 복건성의 작은 산골마을에서 나고 자라며 자연의 미묘하고 다양한 색 감각을 키웠고, 색깔과 형상만으로 시시각각 변하는 계절을 탁월하게 표현하고 있답니다. \n젊은 세대답게 디지털과 아날로그 페인팅이 혼합된 그의 작품들은, 특별한 어딘가로 여행을 떠나는 듯한 기분을 전하고 있습니다.\n특히 24절기를 gif로 만든 시리즈는 젊은 아티스트의 감각이 돋보이는 작품이죠. \n오늘 `입춘`을 맞아 그가 표현한 봄 이미지와 그의 캐릭터인 오렌지색 여우 'Feribo' 등을 움직이는 이미지로 감상하세요. \n구글, 애플, 루이비통과도 협업할 만큼 차세대 작가로 한창 주목받는 그는, 한국 드라마도 좋아하며, 한강 작가의 소설책 표지 그림도 그렸답니다."],
    ["2026-02-05", "미니멀리즘 영화 포스터", "색종이 한두장에 기발한 아이디어를 덧붙여, 영화 한 편을 함축적으로 표현한 `미니멀리즘 영화 포스터 Minimalism Film Poster`입니다.\n'종이 한 장으로' 복잡다단한 영화를 연상케 하는 이 아트포스터는, 스페인의 디자인 그룹 `atipo`가 ‘Minke Paper Gallery’의 오픈을 기념하여 제작했습니다.\n다양한 두께와 다양한 질감과 다양한 색상의 종이를 사용하여, 구기거나 찢거나 태우거나 바느질하는 방식으로 재치있게 영화를 표현했죠.\n예를 들어 '드라큘라'의 포스터는 빨간색 종이 한 장에 구멍을 두 개 뚫었고, '벤자민 버튼의 시간은 거꾸로 간다'는 아래로 갈수록 종이의 주름이 펴지고 있습니다. \n미니멀리즘을 극도로 끌어올린 포스터들은 영화 한 편을 단순하면서도 상징적인 방법으로 보여줍니다."],
    ["2026-02-06", "Harald Sohlberg (1869~1935)", "북유럽의 풍경을 많이 그리는 '하랄 솔베르그'는,\n노르웨이의 대표적인 작가 중 한 명입니다. \n대표작 `겨울밤`은 어두운 밤에도 달빛을 받아 푸르게 빛나는 산의 아름다움을, 열차 안에서 스케치한 후 15년만에 완성한 작품이죠.\n노르웨이의 산악 지대와 호수 등 자연을 선명하게 그리면서도, 어두운 분위기와 신비로움을 불러일으키는 특징을 가지고 있습니다.\n그가 그려내는 북유럽의 자연에서는 온화하면서 낭만적인 분위기가 느껴집니다. \n특히 빛과 그림자의 대비를 강조하는 작품들이 많죠.\n그의 대표작 `겨울밤`은 노르웨이의 동전에도 인쇄되었답니다."],
    ["2026-02-07", "Pieter Bruegel (1525~1569)", "네덜란드 화가 '피터 브뤼겔'은 5~600년 전 평범한 사람들의 일상을 백과사전 같은 그림으로 표현했습니다.\n서민들을 주인공으로 한 풍속화입니다.\n동네 마당에 250명 이상의 어린이들이 모여 여러가지 게임을 하는 그림을 자세히 들여다보면, 요즘 아이들도 즐기는 놀이들이 많네요.\n500년 전 아이들이 말뚝박기, 팽이치기, 굴렁쇠놀이를 하며 놀고, 요즘 전세계 사람들이 즐기는 공기놀이까지 상세히 그려져 있습니다.\n`Children's Game`을 부분확대한 그림들과, '브뤼겔' 작가의 다른 작품들도 함께 감상하세요."],
    ["2026-02-08", "Theo Jansen (1948~ )", "“움직이는 조각, Strandbeest”\n네덜란드의 ‘테오 얀센’은 과학과 예술과 공학을 융합하여 움직이는 조각작품을 만들어내는 ‘키네틱 아티스트입니다.\n물리학을 공부하다 자퇴한 그는, 곤충과 동물의 움직임에서 영감을 받아 '키네틱 아트 Kinetic Art'에 주력한 결과, 1990년 스스로 걷는 `해변동물 Strandbeest` 시리즈를 창조해냈죠. \n‘Animaris Vulgaris’로 라틴어 학명까지 이름 붙은, 이 생물체 같은 작품은 점점 진화하고 있답니다.\n오직 바람만을 등에 업고 살아있는 동물처럼 꿈틀꿈틀 해변을 달리는 그 비밀은 다리 길이의 비율이죠.\n36년 동안 진화해온 이 ‘해변동물’은 PVC 파이프와 나무, 천, 플라스틱 병, 케이블 타이로 구성되었지만 이제는 날개짓까지 합니다.\nhttps://www.youtube.com/watch?v=ANhA94ZqnEQ"],
    ["2026-02-09", "David Hockney (1937~ )", "데이비드 호크니'는 수영장 그림으로 잘 알려진 영국의 팝 아티스트입니다. \n빨간 자켓 입고 수영장을 들여다보는 그림 `예술가의 초상`이 그의 대표작이죠.\n25살 젊은 시절, 로열칼리지대학 졸업에 필요한 에세이 작성에 항의하여 자신만의 `졸업증서`를 제작했답니다. \n위풍당당한 학과장과 총장의 발 아래 짓눌려 고개 숙인 학생들의 모습을 풍자한 작품입니다.\n결국 학교는 그를 졸업시켜 주었답니다.\n초기에는 폴라로이드 카메라와 복사기 등을 이용한 콜라주 작품들이 많았지만, 최근 대부분의 작품은 아이패드로 드로잉한 디지털 작품입니다.\n고흐가 아를에서 `의자`를 그린지 100년이 지난 1988년에는 고흐의 작품을 오마주하여 자신의 스타일로 그렸으며, 2025년에도 다시 또 그렸습니다.\n몇 년 전엔 호크니의 신작 `해돋이`가 서울 삼성동 코엑스 전광판에서 세계 최초로 선보여지기도 했답니다."],
    ["2026-02-10", "모딜리아니 (1884~1920)와 잔느 (1898~1920)", "화가의 꿈을 안고 '에콜 드 파리 (20세기 초 파리로 몰려든 예술가 집단)'에 입성한 이탈리아 청년, 모딜리아니 Modigliani. \n아프리카 토속 미술에 매료되어 길쭉한 타원형 원시부족 가면을 유심히 관찰하고, 인물도 그렇게 길게 그리곤 했습니다. \n하지만 그에겐 술과 가난, 병약함이 떠나질 않습니다. \n이맘때 만난 그의 뮤즈, '잔느 에뷔테른 Jeanne Hebuterne'은 19살의 화가 지망생이자 모델이었습니다.\n14살의 나이 차였지만 그들은 딸도 낳고 잠시 행복한 생활을 합니다.\n`당신의 영혼을 다 알고 난 후에 눈동자를 그리겠다`고 하더니, 어느 순간부터 그림 속 잔느에게 눈동자도 생기기 시작했습니다.\n하지만 3년만에 모딜리아니는 병으로 숨을 거두고 맙니다.\n그리고 이틀 뒤, 잔느도 스스로 모딜리아니를 따라가고 말았습니다."],
    ["2026-02-11", "Akira Kusaka (1966~ )", "오사카에 살고 있는 일러스트레이터 '日下 明 아키라 쿠사카'의 그림은 보들보들한 질감과 환상적인 동화 느낌을 주고 있습니다.\n특히 달과 별이 있는 고요한 밤 풍경을 많이 다루고 있는데, 무한한 상상력이 어우러져 독특한 아름다움을 자아냅니다.\n작가는 광고와 책 표지 일러스트, 동화책, 캘린더 등 모든 작품을 포토샵으로 만든다고 하네요. \n또한 자신이 Repair라는 밴드에서 직접 트럼본을 연주하는, 재주 다양한 젊은 예술가입니다. \n그래서 음악을 소재로 한 일러스트 작품이 많은데, 모두가 동화 같은 이야기를 연주하는 분위기입니다."],
    ["2026-02-12", "고흐의 구두 한 켤레", "1886년 고흐는 파리의 벼룩시장에서 구두 한 켤레를 사다가 캔버스에 옮깁니다. 그렇게 그려진 신발은 미술사에서 가장 유명한 구두가 되죠.\n철학자 하이데거는 그 신발이 농부 아낙네의 것이라 주장했고, 미술사학자는 그렇지 않다고 조목조목 반박했죠.\n또 어떤 학자는 구두는 그 누구 것도 아니며, 둘 다 왼쪽신발이라고 말하기도 했습니다.\n어쨌든 고흐는 해바라기와 의자 등 정물화 (Still Life)를 살아 움직이는 것처럼 그렸지만, `구두` 만큼은 정물화라기보다 '초상화'의 느낌을 줍니다.\n누군진 모르는 구두 주인의 삶의 무게와 애환이 신발 한 켤레에서 전해지네요.\n밑창이 다 닳아버린 낡은 구두는 지나간 시간들의 흔적이고, 구두 그림은 '고흐의 자화상'이라는 생각이 드네요."],
    ["2026-02-13", "Ingrid Smuling (1944~ )", "네덜란드의 예술가 '잉그리드 스뮬링'은 매우 동양적인 정물화를 그립니다.\n꽃이나 과일 등에서 영감을 받은 그녀는 종종 골동품 도자기에다 그 이미지를 담아 정적인 분위기로 정물을 묘사합니다.\n사실주의와 구상 사이의 미묘한 붓 터치로 그림에 묘한 매력을 부여하고 있죠. \n캔버스 크기가 20~30cm로 그리 크지 않은 작품이니 붓질의 세밀함을 짐작할 수 있겠군요.\n특히 그녀의 '그림 속 그림' 시리즈는 르네상스 시대의 인물화라든지 고흐의 자화상 등을 자신의 작품 속에다 다시 재현하고 있습니다."],
    ["2026-02-14", "고디바 Lady GODIVA", "11세기, 영국 코벤트리 영주의 부인 ‘고디바(고다이버)’는 남편에게 과도한 세금 징수를 줄여달라고 간청합니다. \n하지만 남편은, 벌거벗은 몸으로 말을 타고 마을을 한바퀴 돌면 고려해 보겠노라고 하죠. \n고디바가 이를 실행하겠다고 하자, 마을사람들은 아무도 내다보지 않기로 약속했습니다. \n그녀의 숭고한 행동으로 세금은 감면되었지만, 양복 재단사 톰은 슬쩍 훔쳐보다가 그만 장님이 되어버렸죠.\n이후, ‘피핑 톰’이라든지 ‘고다이버이즘’ 같은 단어가 생겨나고, 코벤트리 광장엔 고다이버의 동상도 세워지고, 벨기에에서는 그녀의 이름을 딴 초콜릿도 탄생했습니다.\n'콜리어'부터 '달리'까지 많은 화가들은 `레이디 고디바`를 그렸고, 영국에선 영화도 만들어졌답니다."],
    ["2026-02-15", "The Kiss", "셰익스피어는 키스Kiss를 '수줍어 붉어진 두 순례자의 입술'이라고 찬미했고, 어떤 작가는 '유쾌한 숨바꼭질'이라 표현했습니다.\n이렇듯 키스는 많은 예술가들에게 영감을 주었습니다.\n클림트의 키스는 금빛 황홀경이며, 뭉크의 키스는 왠지 불안합니다.\n로댕의 조각품은 지나치게 사실적이며, 블랑쿠시의 대리석은 엄청 단순하고 소박합니다.\n샤갈의 키스는 꿈 속 같으며, 피카소의 그것은 핑크빛이지만 역시 초현실적이네요.\n일본이 항복하고 2차대전이 끝난다는 소식이 전해지자 수많은 인파들이 뉴욕 타임스스퀘어로 몰려 나왔고, 서로 모르는 사이의 해군과 간호사도 기쁨의 키스를 나누었답니다.\n베를린 장벽에 그려진 '형제의 키스'까지, 예술가들은 각자의 개성대로 다양한 입맞춤을 표현했습니다."],
    ["2026-02-16", "Paul Jacoulet (1896~1960)", "프랑스의 '폴 자쿨레'는, 3살때 도쿄에서 프랑스어를 가르쳤던 아버지를 따라와 평생을 일본에서 살았습니다.\n개인지도로 일본 전통 목판화를 배웠으며, 일본과 중국 남태평양 등 아시아 문화를 소재로 다색 목판화 작품을 제작한 판화가입니다.\n아버지가 사망하고 어머니가 경성제대 의사와 재혼하자, 어머니를 만나기 위해 1930년대에 조선 땅을 자주 방문했었죠.\n조선에 각별한 애정을 갖게된 그는, 1931년 조선인을 목판작업 조수로 고용하였고, 1949년엔 그의 딸 '나성순'을 양녀로 삼기까지 했습니다.\n조선을 소재로 한 작품에는 단정한 선과 화려한 색채가 돋보이며, 한복의 유려한 선을 살리는데 많은 정성을 들였습니다. 다색판화의 장점을 살려 색동옷도 화려하게 표현했습니다.\n양녀 나성순 여사가 2005년 판화 165점을 국립중앙박물관에 기증하면서 '폴 자쿨레'가 우리에게 알려지게 되었답니다."],
    ["2026-02-17", "Elizabeth Keith (1887~1956)", "스코틀랜드 출신의 '엘리자베스 키스'가 부산항에 내린 건 1919년 삼일운동 직후였습니다. \n일본에 근무하게 된 제부를 따라 자매가 함께 석달 계획으로 여행을 왔다가 귀국길에 조선을 들렀죠.\n조선의 산하, 한복을 입은 사람들, 총칼 차고 검문하는 일본 경찰 등을 보면서 그녀는 애틋한 마음과 조선에 대한 애정을 갖게되었고, 동생이 귀국한 후에도 혼자 남아 5년을 더 지냈답니다. \n동대문 근처 보구녀관 (普救女館)에 머물며 서울과 평양, 함흥, 원산 등지에서 수채화를 그렸고, `달빛 아래의 동대문` 작품의 성공에 힘입어 많은 목판화 작품을 남겼습니다. \n그녀는 일제 강점기 시대에 일본과 조선을 오가며, 그림을 통해 일본의 식민지 정책을 규탄하고, 조선인의 고통을 호소하는 글을 써 책(Old Korea : The Land of Morning Calm)을 펴내기도 했습니다."],
    ["2026-02-18", "올랭피아 Olympia", "미술 역사상 가장 큰 스캔들을 일으켰던 작품은 마네의 `올랭피아`입니다.\n새하얀 시트 위에 비스듬히 누운 여인이 벌거벗은 채 관객을 똑바로 쳐다보고 있습니다. 조금의 부끄러움도 없으며, 그림 속의 흑인 하녀와 고양이도 많은 의미를 갖고 있죠. \n1863년에 그려진 이 작품은, 이보다 300년 전 티치아노가 그린 `우르비노의 비너스` 등의 작품들과 매우 닮았습니다.\n300년 전 '비너스'를 참고하여 그린 `마네의 올랭피아`는, 이후 세잔 고갱 모딜리아니 피카소 등 많은 작가들에게 영향을 끼쳤습니다. \n그리고 패러디 작품들도 끊임없이 만들어졌습니다. 심지어는 한국의 정치판을 풍자한 그림까지도 있었죠.\n예술가들은 늘 이전의 작품을 토대로, 그 위에 자신의 스타일을 담은 새로운 것을 만들어냅니다. \n그래서 훌륭한 화가는 모방하고, 위대한 화가는 훔친다고 합니다."],
    ["2026-02-19", "Milton Avery (1893~1965)", "거의 독학으로 미술공부를 한 미국 화가 '밀튼 에브리'는, 마티스의 열렬한 팬이었습니다. \n사물을 색과 면으로 단순화시켜 시적으로 표현한 그의 그림은, 100년 전 미국 추상회화의 대표작들이죠.\n그가 캔버스에다 담은 부드러운 색감을 보는 것만으로도 마음이 평온해지는 화가 '밀톤 에브리'는, '사각형의 색깔덩어리 화가 - 로스코'의 스승이기도 합니다.\n마크 로스코가 넓은 캔버스를 색면만으로 채워 감동을 주었다면, 그의 스승 '밀톤 에브리'는 넓은 색면으로 풍경화와 정물화 인물화 등 다양한 작품을 남겼습니다."],
    ["2026-02-20", "미스터리 서클 Mystery Circle", "‘미스터리 서클’ 혹은 ‘크롭서클 Crop Circle’은 곡물이 일정한 방향으로 누워 전체적으로 기하학적 무늬가 만들어지는 것입니다.\n그 원인은 UFO착륙설 외에도 회오리바람, 정전기, 지자기, 중력, 인간조작 등 여러가지 설이 있으나 아직 정확히 밝혀지지 않았습니다. \n현재까지 전세계적으로 12,000개의 크롭서클이 발견되었다고 하네요.\n영국의 스톤헨지 근처 밭에서는 2001년 직경 238m의 공간에 409개의 서클이 발견되기도 했답니다.\n페루의 사막에 펼쳐진 `나스카 라인 Nasca Line` 중에는 거미, 벌새, 고래, 원숭이 등 동물들도 그려져 있습니다. \n바다 속의 어떤 수컷 복어는 짝짓기를 위해 직경 2m짜리 ‘크롭서클’을 만든다고 하네요.\n대지를 캔버스 삼아 만들어진 초자연적 이미지들을 구경해보세요."],
    ["2026-02-21", "Jack Vettriano (1951~2025)", "스코틀랜드 출신의 화가 '잭 베트리아노'는, 광산의 기술자로 일하며 틈틈이 그림을 그리다가 전시회를 통해 인기작가가 되었습니다.\n21살 생일날 여자친구한테서 수채화 물감을 선물받았는데, 이 때부터 독학으로 그림을 시작했답니다. \n팜므파탈과 신비로운 남성을 담은 관능적인 그림들이 관람객들의 눈길을 사로잡았죠.\n영국에서 가장 인기있는 작품은 'The Singing Butler (노래하는 집사)'.\n거센 비바람 속에서도 우아하게 춤추는 남녀, 낭만적인 해변 배경, 그리고 항수어린 분위기가 영화처럼 어우러진 작품입니다.\n하지만 가운데에서 춤추는 주인공보다 균형을 맞추기 위해 우산을 받쳐들고 화면 양쪽에 배치된 하녀와 집사의 움직임이 더 율동적입니다.\n작품 속 주인공들은, 20C 초 통속적인 누아르 영화의 한 장면을 로맨틱하게 연출하고 있답니다."],
    ["2026-02-22", "슈타츠오퍼의 무대 막", "150년 전에 개관한 비엔나 국립오페라극장 (슈타츠오퍼)는 1998년부터 매년 새로운 현대미술 작품으로 무대막을 걸고 있습니다. \n이 기발한 프로그램은, 미술관이 아닌 공공장소에 미술작품을 전시하는 단체 ‘MIP(Museum in Progress)'와의 공동 작업입니다. \n공연장을 현대미술의 전시공간으로 활용하는 셈이죠. \n선정된 작품은 오페라의 한 시즌 동안 메인 커튼으로 걸리는데, ‘데이비드 호크니’와 '제프 쿤스' 등 이름난 현대미술 작가들의 작품이 공연장 눈 앞에 펼쳐져 있답니다.\n2026년 올해에는 아프리카 가나의 아티스트 El Anatsui의 작품으로, “우리의 노래를 받아주세요”라는 제목의 무대 막입니다. \n아프리카 전통시장에서 흔히 볼 수 있는 나무 쟁반에서 아이디어를 얻어 만든 작품으로, 관객과의 문화적 뿌리를 연결하는 의미를 담고 있습니다."],
    ["2026-02-23", "Deb Garlick (1966~ )", "캐나다의 일러스트레이터 '뎁 개릭'은 화가이면서, 푸드 스타일리스트이자 사진작가이기도 합니다.\n그녀의 작품들 중에서도 특히 모노톤 색채로 그린 분위기 있는 풍경은 많은 사랑을 받고 있는 작품이죠.\n흑백의 대비는 강하지만 날카롭지 않고 정적인 스타일이어서 동양적 감성을 느낄 수 있습니다.\n고요하면서도 적막한 가운데 평화로움이 느껴지는 작품들입니다"],
    ["2026-02-24", "Christian Krohg (1852~1925)", "북유럽 '스카겐 화가그룹 Skagen Painters' 중 한 명인, 노르웨이의 '크리스티안 크로그'는 자연주의 화가이자, '뭉크'의 스승입니다.\n그의 그림들은 영화 속의 한 장면을 정지시켜 보여주는 듯, 그 뒤에 있을법한 풍부한 서사를 담고 있습니다.\n바닷마을 스카겐의 특징을 담은 주변의 인물들을 많이 그렸는데, 어부들의 거친 삶과 고된 노동에 지친 이웃들을 자주 등장시켰답니다.\n아기는 요람에서 평화롭게 잠들었지만 하루 일과에 지친 어부의 아내는 잠이 들고 말았군요.\n그림 속에 등장하는 그의 아내 '오다 크로그' 역시 화가였습니다."],
    ["2026-02-25", "Zao Wou-Ki (1920~2013)", "중국에서 태어난 화가 '자오우키 趙無極'는, 20대 후반 프랑스에 정착하면서 동서양의 화법이 접목된 추상미술을 시도했습니다. \n항저우에서 수묵화를 공부한 그는 유럽 미술에 대한 선입견을 가지고 파리에 도착했지만, 점차 추상적인 모더니즘을 융합하여 역동적인 작품을 만들어냈습니다.\n힘찬 붓질과 강렬한 색채, 물감 흩뿌리기 등으로 표현된 그의 작품에서 인상주의의 화풍이 많이 느껴집니다. \n마티스, 피카소, 세잔, 파울 클레의 영향을 받았으며, 석판화 작품도 많이 남겼습니다."],
    ["2026-02-26", "Agostina Segatori (1841~1910)", "이탈리아의 시골마을에서 태어난 '아고스티나 세가토리'는, 스무살 무렵에 파리로 와서 모델 일을 시작했습니다.\n마네의 그림 속에서 `이탈리아 여인`으로 처음 등장한 이후 고흐와 코로, 드가, 르누아르 등 많은 인상파 화가들의 작품 속 주인공이 되었답니다.\n그녀는 한때 열두살 아래 띠동갑 연하인 고흐의 연인이기도 했죠.\n'탬버린'이란 이름의 카페 (Café du Tambourin)도 직접 운영했는데, 파리 예술가들의 모임의 장소였습니다.\n고흐도 집 근처의 이 카페에서 식사비 대신 정물화 그림을 주기도 했으며, 그 그림은 카페 벽에 걸렸답니다.\n고흐의 작품전시회도 여기서 열린 적이 있습니다.\n르누아르는 카페 이름에 맞추어, 탬버린 악기에다 그녀 가족을 그리기도 했습니다."],
    ["2026-02-27", "Johannes Vermeer (1632~1675)", "네덜란드 황금시대의 신비한 걸작, `진주 귀걸이를 한 소녀`는 '요하네스 페르메이르'가 남긴 37작품 중 하나입니다. \n많은 수수께끼를 지닌 이 작품의 포인트는 역시 진주 귀걸이. \n진주의 영롱함은 놀랍게도 붓으로 '톡 찍어' 표현한 간단한 묘사입니다. \n그는 당시 무척 값비싼 푸른색 안료를 많이 썼는데, 울트라마린 (청금석)이라는 보석에서 추출한 파란색 물감이랍니다. \n화가는 세상을 떠난 후 오랜 시간 잊혀졌다가, 200년 넘게 지난 후에야 비로소 '진주귀걸이 소녀의 특별한 빛'이 재발견되었답니다."],
    ["2026-02-28", "John Singer Sargent (1856~1925)", "미국의 '존 싱어 서전트'는 활달한 붓 터치로 19세기 상류층 인물들을 우아하게 보이도록 그린, 뛰어난 인물화가입니다.\n그의 대표작은 단연코 `마담X`의 초상화. \n그림 속 주인공은 파리 사교계에서 많은 스캔들을 만들어내던 스타였습니다.\n살롱 전시회 때 마담X의 드레스는 어깨 끈이 자연스럽게 흘러내려져 있었죠. \n하지만 외설적이라는 당시 비평가들의 여론에 못 이겨, 작가는 전시회 도중에 어깨 끈을 고쳐 그렸다고 하네요.\n19세기에는 상류층 여성들의 인물화를 많이 그린 '서전트'이지만, 20세기 1차대전 때는 프랑스의 전장에서 가스 공격의 참상을 목격하고 눈에 붕대를 감은 병사들을 화폭에 담기도 했습니다. "],
    ["2026-03-01", "Paul Gauguin (1848~1903)", "증권회사 다니던 '고갱'이 본격적으로 화가가 되려 한 것은 30대 중반.\n‘고흐’의 초대를 받아 아를 Arles에서 같이 그림도 그리고, ‘밤의 카페’도 다니며 잘 지냈습니다. 하지만 예술적 충동으로 헤어져 빈털털이로 돌아왔죠. \n하숙비 대신 인테리어용으로 부엌 찬장 거울에다 자화상을 그렸는데, 그 그림은 지금 박물관에 걸려있답니다.\n이듬해, 고갱은 순수한 자연의 예술을 찾기 위해 타히티로 갑니다.\n그곳에서 열대의 밝고 강렬한 색채로 원시적인 작품을 그리다 돌아왔으나, 파리에는 차가운 냉대뿐. 그는 다시 타히티로 돌아갑니다. \n당시 타히티에는 없었던 해바라기 씨앗을 구해다 심었고, 첫 해바라기가 꽃을 피웠을 때는 고흐에 대한 기억을 되살리며 해바라기 정물화도 그렸습니다. \n타히티에서 머물던 마지막 즈음, 고갱은 “우리는 어디서 왔고, 누구이며, 어디로 가는가”라는 최후의 대작을 그렸답니다. "],
    ["2026-03-02", "Bernard Buffet (1928~1999)", "프랑스 화가 '베르나르 뷔페'는, 모든 것이 파괴되던 2차대전 중에 초등학교를 중퇴하고 야간학교에 다니며 그림공부를 했습니다. \n깡마른 인물과 수직선, 수평선을 이용하여 전쟁 후의 불안함을 묘사하였죠.\n당시의 삭막하고 쓸쓸한 풍경과 메마른 사람들, 슬픈 피에로, 좌절의 초상 등을 그림에 담았습니다. \n가혹할 정도의 날카로운 묘사로 현대와 도시의 고독과 불안함을 잘 표현한 화가입니다.\n그가 서른살 무렵, 작가이자 가수인 '애나벨 Annabel'을 처음 만났답니다. \n첫눈에 서로 사랑에 빠진 그들은 100km나 떨어진 곳에 살았지만 매일 만났으며, 결혼 후 40년간 서로의 예술을 이해하며 행복하게 살았습니다.\n자신의 마지막을 예상했던 뷔페는, 유언장마저 정물화로 남겼답니다. \n`내 모든 것을 애나벨에게...`라는 글과 함께, 손가락에다 물감 묻혀 지장까지 찍은 진심어린 작품입니다."],
    ["2026-03-03", "정월 대보름과 달", "달이 떴다고 전화를 주시다니요\n이 밤 너무나 신나고 근사해요.\n내 마음에도 생전 처음 보는\n환한 달이 떠오르고\n산 아래 작은 마을이 그려집니다.\n간절한 이 그리움들을,\n사무쳐 오는 이 연정들을\n달빛에 실어 \n당신께 보냅니다\n세상에,\n강변에 달빛이 곱다고\n전화를 다 주시다니요\n흐르는 물 어디쯤 눈부시게 부서지는 소리\n문득 들려옵니다.\n- 김용택 시인"],
    ["2026-03-04", "Martial Raysee (1936~ )", "프랑스의 중세 마을에서 살고있는 '마르샬 레이스', 그는 고전의 명작들을 지금 이 시대 관점에서 재해석하는 '누보 레알리즘' 작가입니다.\n그의 대표작은 `Made in Japan`.\n19세기 '앵그르'의 `그랑 오달리스크` 작품을 소재로 하여 재해석한 이 작품에는 매우 도발적인 패러디를 담고 있습니다.\n1960년대 당시 유럽의 공산품을 마구잡이로 베껴다가 세계시장에 진출하던 일본을 빗대어 제목을 붙였답니다.\n그림 속 '오달리스크'는 프랑스 제품을 흉내낸 일본제 실크 스카프를 머리에 두르고 있으며, 작가는 여인의 머리 위에다 플라스틱 파리를 슬쩍 배치하여 일본을 조롱하고 있죠.\n이처럼 기존의 작품에다 형광 색채를 입히고, 현란한 감각의 추상작품을 만들어내는 '마르샬 레이스'는, 프랑스의 대표적인 팝아티스트입니다."],
    ["2026-03-05", "Cezanne (1839~1906)", "사과 한 알로 파리를 놀라게 하겠다'고 얘기한 '세잔'은 수많은 사과 정물화를 그렸습니다.\n어릴 적 학교에서 왕따 당하던 '에밀 졸라'를 도와준 적이 많았는데, 졸라가 감사의 뜻으로 전해준 사과로 인해 서로는 40년간 예술적 우정으로 이어졌죠.\n하지만 훗날 '졸라'는 소설 속에서 '세잔'을 실패한 화가로 표현하고, 이 때문에 그들은 절교하고 맙니다. \n(이런 배경으로 그들이 자랐던 마을의 TGV역 출구에 그들의 이름을 붙였지만 방향은 서로 반대 방향이랍니다.)\n'세잔'은 좌절하지 않고 자신의 작품세계를 굳건히 지켰습니다.\n모든 인상파 화가들이 자연의 빛을 쫓아다닐 때, 그는 사물의 색채와 구조적인 외형 탐구에 집중했죠.\n`생 빅투아르 산`은 200점 넘게 그렸고, `목욕하는 사람들`도 100점 이상이나 그리며, 구-원뿔-원통형으로 이루어지는 사물의 형태와 기하학적 구도를 중요시했답니다."],
    ["2026-03-06", "Fernando Botero (1932~2023)", "콜롬비아 화가 ‘보테로’의 작품은 아마도 미술사에서 가장 알아보기 쉬운 작품 중 하나일 겁니다.\n남미의 피카소’라 불리는 그의 작품 특징은 '풍만함'입니다.  \n‘보테리즘 Boterismo’ 이라 이름 붙여진 '팽창된 볼륨감'이죠. \n르네상스 예술을 공부하러 이태리로 갔다가 부피감의 중요성을 강하게 느꼈답니다. \n50년 넘게 뚱뚱한 인물과 동물을 그렸으며, 심지어 꽃병같은 정물까지도 과장되게 그렸습니다. \n하지만 작가는 말하길,\n“뚱뚱한 사람을 그린 것이 아니다. 다만 볼륨을 예찬할 뿐`이라고 합니다.\n그는 고전 명작들까지도 자신의 스타일로 재해석했습니다. \n“모나리자”를 어안렌즈로 확대한 것처럼 표현했으며, 벨라스케스와 고야의 작품도 보테로 스타일로 표현했답니다."],
    ["2026-03-07", "Botticelli (1445~1510)", "명작 `비너스의 탄생`은 르네상스 시대의 화가 '보티첼리'의 작품입니다. \n비너스의 모델은 그가 평생 독신으로 살면서 짝사랑했던 '시모네타'.\n15살에 베스푸치 가문으로 시집온 '시모네타'는 피렌체 최고 '얼짱'이었죠. \n첫눈에 그녀를 흠모하게 된 보티첼리는, 귀족 가문의 며느리에게 마음을 표현할 수는 없었답니다. 그런데 시모네타는 22살 나이에 결핵으로 죽고맙니다.\n상심한 보티첼리는 그의 작품에다 '시모네타'를 그려넣기 시작했죠.\n미의 여신 비너스 외에도 자애로운 성모 마리아, 지혜의 여신 아테나, 모세의 지혜로운 아내 세포라 등 다양한 모습으로 그녀를 부활시켰답니다.\n가끔은 그림 속 한구석에다 자신도 그렸던 보티첼리는, '시모네타의 발 끝에 묻어달라'는 유언을 남기고 세상을 떠났습니다.\n피렌체 얼짱 '시모네타'는, 보티첼리 덕분에 21C에도 컴퓨터 디자인 프로그램의 모델로 활동중이랍니다. "],
    ["2026-03-08", "나혜석 (1896~1948)", "꽃같은 삶을 살았던 나혜석. 화가이며 문필가였던 그녀는, 여자이기 전에 인간이었고, 인간이기 전에 예술가였습니다.\n그녀의 첫사랑은 동경 유학시절에 만난 시인 최승구. 그가 폐병으로 요절한 후, 춘원 이광수와도 가까웠으나 오래 가진 못했죠.\n나혜석이 3.1운동으로 옥살이할 때, 전에 알던 변호사 김우영의 도움을 받고, 두사람은 결혼을 합니다.\n결혼 조건 중에는, '최승구의 묘지에 비석을 세워줄 것'도 있었고, 신혼여행지는 첫사랑의 무덤이 있는 고흥이었답니다. \n나혜석은 남편과의 유럽 여행중, 파리에서 외교관 최린과 사랑에 빠지고 결혼생활은 10년만에 막을 내립니다. 최린에게도 배신 당하죠.\n승려가 되려고 수덕사에 5년을 머물렀으나 뜻을 이루진 못하고, 대신 제자 '이응로 화백'을 길러냈죠.\n인형이 되기를 거부한 신여성 - 나혜석의 작품은, 거칠고 활달해보이지만 우울한 내면의 정서도 담고 있습니다."],
    ["2026-03-09", "Grant Wood (1892~1942)", "미국 아이오와 출신의 ‘그랜트 우드’가 “아메리칸 고딕”을 시카고미술관 주최의 콘테스트에 출품했을 때, 심사위원들은 ‘코믹한 발렌타인 카드’라며 평가절하했습니다. \n하지만 미술관의 후원자가 심사위원들을 설득하여 상금 $300를 겨우 받았습니다. \n얼마 후 대공황이 닥치면서 이 작품은 사라져가는 농경사회의 향수를 표현했다고 하여 큰 인기를 얻게 되었고, 미국의 개척자 정신을 묘사했다는 평가를 받게 되죠. \n“아메리칸 고딕 American Gothic”은 자신의 여동생과 마을의 치과의사를 모델로 하여, '그런 집에 살만한 부류의 사람들'을 그린 작품입니다. \n엄숙한 표정의 두 남녀를 간결하고 사실적으로 표현해 고집스러움이 느껴집니다. \n그림의 배경이 되고 있는 집의 건축 양식을 따서, 작품 제목을 “아메리칸 고딕”이라 붙였답니다. \n지금도 ‘가장 미국적인 작품’이라는 인기 덕분에 많이 패러디되고 있죠."],
    ["2026-03-10", "박수근 (1914~1965)", "강원도 양구 산골에서 태어난 화가 박수근은, 한국전쟁 때 미8군PX (현 신세계백화점) 매점에서 미군들의 초상화를 그려주고 있었습니다. \n이곳에서 경리 일을 보며 주문받던 서울대 학생 박완서(1931~2011)는 '간판쟁이 박씨'를 몹시도 구박했답니다. \n어느날 박수근이 자신의 화집을 가져와 `절구질 하는 여인`의 그림을 보여주자, 그 이후 보는 눈이 달라졌다고 합니다.\n이러한 인연으로 박완서는 첫소설 `나목(裸木 1970년)`을 씁니다. \n초상화 가게에서 일하는 화가의 삶을 그린 이 소설의 마지막 부분에 박수근의 대표작 `나무와 여인`이 나오기도 하죠.\n거칠고 투박하여 '화강암 질감'이라 일컬어지는, 박수근 화백의 예술에는 '서민들의 어진 마음'이 담겨있습니다. \n고단한 삶 속에서도 힘겨움을 탓하지 않고 그렇게 살아가는 무던한 서민들이 그의 작품 속 주인공입니다."],
    ["2026-03-11", "Gilbert Legrand (1952~ )", "프랑스 파리에서 태어나 광고회사에서 일하던 '질베르 르그랑'은, 재활용의 마술사입니다.\n일상의 평범한 물건들에 재치있는 그림을 그려 유머러스한 캐릭터로 변신시키고 있습니다.\n예를 들어 슈퍼맨으로 변신한 경첩, 인디언 추장이 된 구두솔, 서로 키스하는 가위 등등.\n작가의 독특한 해석으로 주변에서 흔히 보는 생활용품들은 위트있는 작품으로 변신하죠.\n놀랍고 재미있는 상상력입니다."],
    ["2026-03-12", "Koloman Moser (1868~1918)", "오스트리아의 '콜로만 모저'는 20세기 그래픽 아트에 큰 영향을 준 예술가입니다.\n클림트, 에곤 실레 등과 함께 의기투합하여 '비엔나 분리파'를 결성하여 새로운 예술을 만드는 활동을 했죠.\n화가이면서도 텍스타일 디자인, 가구 디자인, 잡지와 무대 디자인 등 다양한 분야에서 활동했습니다.\n그는 직선과 기하학적인 형태에다 아르누보 스타일의 곡선을 잘 조합해서 썼습니다.\n20세기 모더니즘 디자인의 태동을 일으킨 '콜로만 모저'의 작품은, 지난해 서울로 와서, '비엔나 1900-꿈꾸는 예술가들' 전시회를 통해 많은 사람들의 관심을 끌었답니다."],
    ["2026-03-13", "매화 梅花", "옛선비들은 매화 그림을 '구구소한도 九九消寒圖'라 불렀습니다.\n동지에 매화 아홉가지를 그려놓고 하루에 한송이씩, 아홉가지에 아홉송이씩을 다 그리고나면, 매화가 꽃을 피우며 봄소식을 전한다는 뜻이죠.\n동지부터 (9x9)81일이 지나는 3월 초에 매화가 활짝 피는데, 광양의 매화축제도 오늘부터 열린다고 하네요.\n조선시대 '전기(田琦)'는 매화를 즐겨 그린 화가입니다. 어깨에 거문고를 맨 남자가 매화 숲 속 초옥의 친구를 찾아가는 `매화초옥도(梅花草屋圖)`를 그렸죠.\n추사 김정희와 가까웠다는 연유로 신안 임자도로 유배를 갔던 '조희룡' 역시 `묵매도` 등 매화의 걸작을 남겼습니다.\n신사임당의 큰 딸 (율곡 이이의 누이) '이매창'도 `달빛매화`를 그렸으며, '오원 장승업'은 특유의 강렬한 스타일로 `홍백매 紅白梅 열폭 병풍`을 그렸답니다.\n시서화에 뛰어난 조선의 정조도, 영친왕비 이방자 여사도 매화에 관한 글과 그림을 남겼습니다."],
    ["2026-03-14", "Pablo Picasso (1881~1973)", "피카소는 '사물의 전체를 표현하기보다는 특징과 움직임을 찾고, 불필요한 요소를 배제한 다음 캔버스 위에다 그려야한다'고 했습니다. \n이런 특징은 미니멀한 `라인 드로잉 Line Drawing` 작품에 잘 나타나있죠. \n종이에서 펜을 떼지 않고, 한 번에 동물의 윤곽선과 움직임을 표현한 One Line Drawing은 단순함에서 오는 경이로움이 느껴집니다.\n단골 레스토랑에 가서는 식사를 주문하고 기다리는 동안에도 냅킨이나 영수증, 식탁보에다 라인 드로잉 그림을 남겼다고 하네요. \n그때마다 주인은 식사비 대신 그림을 받겠다고 제안했고, 피카소도 흔쾌히 ~~ ㅎㅎ.\n<피카소와 황소>\n피카소는 데생과정에서 황소를 엄청나게 잘 그린 다음, 이를 단순화시키고 생략해 '황소의 본질'만을 남겼습니다.\n그리고, 낡은 자전거는 피카소의 손을 거치며 `황소머리`라는 새로운 가치로 창조되었답니다."],
    ["2026-03-15", "David Zinn (1973~ )", "미국 미시건대학에서 영문학을 전공한 '데이비드 진'은, 길거리 보도블럭이나 벽돌담 모퉁이가 자신의 예술공간입니다. \n그 갈라진 틈 사이에다 동화나 애니메이션 같은 기분 좋은 일러스트를 그리고 있습니다. \n그림을 그리는 도구는 분필 몇 개와 목탄들. 항상 현장의 특성에 맞게 즉흥적으로 만들어지죠.\n단순해보이는 작품이지만 3D기법을 이해해야만 그릴 수 있는, 나름 난이도가 있는 스트리트 아트입니다. \n그의 작품에 자주 등장하는 캐릭터는, 눈이 머리 위에 달린 초록색 몬스터 '슬러고 Sluggo'와 날개 달린 돼지 '필로미나 Philomena' 그리고 모험심이 강한 쥐 '나딘 Nadine' 등.\n그들은 말 한 마디 없어도 길거리를 지나는 사람들과 재미있게 소통하고 있답니다.\n하지만 분필로 그려졌기에 비가 오면 그들은 모두 사라져버리고 말겠죠. ㅠ"],
    ["2026-03-16", "Oskar Kokoschka (1886~1980)", "오스트리아의 화가이자 극작가인 '오스카 코코슈카'는, 강렬한 표현주의 초상화와 풍경화로 잘 알려져 있습니다.\n클림트, 에곤 실레와 함께 비엔나 모더니즘을 대표하는 화가입니다.\n대표작은 `바람의 신부 Bride of the Wind`. \n코코슈카 자신과 작곡가 말러의 미망인 '알마 말러'가 거친 바다 한가운데에서 쉬고있는 모습을 보여주는 작품입니다.\n코코슈카가 소문난 바람둥이 여자 알마를 만난건 25살 무렵. 7살 연상의 미망인과 불같은 연애를 하다가, 1차대전에 징집되면서 3년만에 헤어지고 말죠.\n드레스덴에서 미술아카데미 교수로 활동했으나 코코슈카의 작품은 퇴폐미술로 낙인찍혀 압수되고 작품활동도 금지 당했습니다.\n결국 그는 영국으로 망명해 풍경화를 그리면서, 나치주의에 항거하는 정치적 이념이 담긴 포스터를 제작하기도 했습니다."],
    ["2026-03-17", "Hans Dahl (1849~1937)", "노르웨이의 자연주의 화가 '한스 달'은 북유럽의 피오르드 풍경에 소녀들을 그려 넣었습니다.\n피오르드 Fjord는 빙하가 깎아 만든 U자형 지형인데, 계곡 양쪽의 급한 절벽이 장관을 이루고, 해안선을 따라 내륙 깊숙이 들어온 바닷물은 호수처럼 잔잔하답니다.\n활기찬 색채와 전통 의상을 입은 노르웨이 소녀들의 묘사가 매력적이네요.\n대자연 속에서의 고단한 일상이지만 그림 속 소녀들은 미소를 잃지 않고 있어 친밀감이 느껴집니다."],
    ["2026-03-18", "Arnold Marc Gorter (1866~1933)", "네덜란드의 풍경화가 '아놀드 고터'는 계절이 변하는 시골 풍경을 많이 그렸습니다.\n작은 시골에 살던 어린 시절부터, 꽃을 그리는 어머니(화가)에게서 그림을 배우기 시작했죠. \n청년 시절, 암스테르담으로 진출하여 큰 성공을 거두었습니다.\n한때는 네덜란드 여왕의 미술 지도교사이기도 했었죠.\n성공한 이후에도 그는 틈틈이 시골로 가서 숲을 지나는 작은 개울가에 앉아 그곳 풍경을 그렸답니다. \n특히 사과꽃 배꽃 피는 봄날, 오두막에서 물 긷는 아낙의 모습은 그의 시그니처이죠. \n같은 풍경을 각각 다른 각도에서 여러 점을 남겼습니다."],
    ["2026-03-19", "Camille Claudel (1864~1943)", "열아홉에 '로댕'의 제자로 들어간 '클로델'은 조각가로서의 천재적 재능을 발휘하고 로댕의 연인이 되지만 이때부터 불행이 시작됩니다.\n판화 그림에서 영감을 받은 작품 “파도”는 곧 그녀에게 다가올 큰 슬픔을 암시하고 있죠.\n`샤쿤탈라 (마법에 걸린 샤쿤탈라가 남편과 재회하는 인도 이야기)`를 여러 버전 만들었는데, 청동 소재의 작품은 `버려짐` 이라는 제목으로 발표합니다. \n이미 동거녀가 있던 로댕에게 사랑을 원하는, 클로델의 몸부림같은 제목입니다.\n이 와중에 로댕은 클로델의 아이디어를 베껴 자기 작품을 발표하죠.\n클로델의 작품 `성숙의 시대`에서는, 젊은 여성이 무릎 꿇은 채 손을 뻗지만 노인은 노파에게 끌려가고 있습니다. \n로댕은 이 작품에 크게 맘 상해 모든 관계를 끊게 됩니다. \n그리고 1913년 그녀는 정신병원에 갇히고, 무려 30년간이나 그곳에 있다가 고독한 죽음을 맞았답니다."],
    ["2026-03-20", "Gwen John (1876~1939)", "영국의 '그웬 존'은 뛰어난 예술적 재능을 가졌음에도 불구하고, 로댕의 숨겨진 여인이라는 꼬리표 때문에 생전엔 주목받지 못한 화가입니다.\n그녀는 20대 후반 그림공부를 위해 파리로 갔으나 돈을 벌어야 했기에 모델 일을 시작하죠. \n모델로서 로댕을 만났지만 이내 애인이 됩니다. 당시 로댕의 나이는 63세.\n하지만 우유부단한 로댕과는 아무런 비전이 없다는걸 깨닫고 조용히 떠납니다. 내성적인 성격 탓에 수많은 편지를 써놓고도 보내지 않았죠.\n화가로서는 누구보다 당당했고 자신감도 있었지만, 로댕의 그림자를 지우기 위해 은둔의 길을 선택합니다.\n30대 중반, 파리 근처 시골마을로 가서 고양이와 함께 평생을 살았답니다. \n로댕에 의해 잊혀진 두 예술가 - 까미유 클로델은 정신병원으로, 그웬은 스스로 쌓은 성 안으로 들어가고 말았네요. \n그녀의 그림에서 고독과 슬픔이 묻어나는 이유는 그렇습니다."],
    ["2026-03-21", "Childe Hassam (1859~1935)", "보스턴 근처에서 태어난 미국의 인상주의 화가 '차일드 하쌈'은 도시 풍경과 해안가 자연을 많이 그렸습니다.\n그의 신념은 '대기와 자연광선의 위대한 풍경을 그리는 것'.\n그래서 그의 풍경은 빛에 따라서 따뜻하기도 하고, 축축하고 우중충하기도 합니다.\n특히 바다와 하늘의 색을 오묘하게 표현한 인상주의 화가입니다.\n1차대전 때 미국의 참전 퍼레이드를 보고 애국열정이 일어나, \n'깃발 시리즈'를 30점가량 그리기도 했답니다.\n모네가 파리 거리의 삼색 깃발을 그린 것에 영향받은 듯하네요."],
    ["2026-03-22", "Roger Broders (1883~1953)", "프랑스의 일러스트레이터 '로저 브로더스'는 아르데코 스타일의 여행 포스터로 유명한 예술가입니다.\n특히 프랑스 철도회사 PLM (Paris Lyon Mediterranee)는 10년 넘게 '로저 브로더스'를 후원하며 포스터 제작을 의뢰했죠.\n과감한 컬러와 단순한 선을 활용해 그래픽이 돋보이는 포스터를 제작했습니다.\n그가 제작한 고전적이고 세련된 여행 포스터는 지금도 인테리어 장식용으로 많은 사랑을 받고 있답니다."],
    ["2026-03-23", "Diego Velazquez (1599~1660)", "그림 속 이 어린 소녀는, 스페인 화가 '벨라스케스'가 그린 `마르가리타 테레사 공주`입니다.\n당시 합스부르크 왕가는 재산을 지키고 영토를 확장시키기 위해, 같은 가문 안에서 정략결혼을 시켰습니다.\n궁정 화가 '벨라스케스'는 마르가리타 공주를 어릴 때부터 그려왔습니다.\n외삼촌과의 결혼은 정해져 있었고, 이렇게 잘 크고 있다는 뜻으로 초상화를 그려서 상대방 집안에 보냈던 거죠.\n'벨라스케스'가 마르가리타 공주를 그린 걸작은 `시녀들 Las Meninas`.\n130년쯤 지난 후, '고야'가 이 작품을 따라 그렸으며, 300년 후에는 '피카소'도 `마르가리타 공주의 Las Meninas`를 무려 45점이나 그렸습니다. \n'마네, 드가, 보테로, 달리' 등 많은 예술가들이 `시녀들`의 오마쥬 작품을 남겼으며, 한국에서도 보그잡지사가 조영남과 함께 패러디했답니다. "],
["2026-03-24", "Raoul Dufy (1877~1953)", "화가 '라울 뒤피'의 작품에서는 밝고 장식적인 색채와 스케치하듯 빠르게 그은 선들로 리듬감이 느껴집니다.\n그의 그림 소재는 다양합니다. \n연회와 뱃놀이, 경마장, 요트경기, 서커스, 투우, 오케스트라, 산책길의 풍경, 해변, 창이 열린 실내 등 모두 일상에서 쉽게 접할 수 있는 것들을 그렸죠. \n그는 간결하면서도 유창하고 상당히 리드미컬한 스타일로 일상의 소재들을 작품에 담아 삶의 기쁨과 평화를 일깨워 주었습니다. \n음악이 묻어있는 그의 그림에는 경쾌함과 즐거움이 있네요.\n모차르트와 드뷔시에 헌정하는 그림을 그리기도 했으며, 1937년 파리에서 만국박람회가 열렸을 때는 당시 세계에서 가장 큰 벽화 `전기 요정`을 그렸답니다.\n빛에 관한 신화와 역사와 과학이 담긴 작품으로, 제우스의 번개에서부터 에디슨의 전기에 이르기까지 모두 110명의 인물들이 60m짜리 벽화에 그려져 있습니다. "],
["2026-03-25", "Camille Pissarro (1830~1903)", "풍경화의 대가인 프랑스의 '카미유 피사로'는 고흐, 모네, 르누아르 등 인상주의 화가들의 정신적 지주였습니다.\n인상파 동료들 중 가장 나이 많은 맏형답게 격려과 도움을 아끼지 않았습니다.\n초기에 어두운 색상을 많이 쓰던 세잔도 피사로의 조언 덕분에 원색의 밝은 그림을 그리게 되었죠.\n피사로 역시 인상파의 막내들 쇠라와 시냑의 점묘법에서 아이디어를 얻기도 했답니다. \n피사로는 소박한 전원풍경과 근대화 되고있는 도시풍경들을 많이 그렸습니다.\n나이 들어서 눈병이 심해지자 야외보다는 실내에서 그림 그리기로 했죠.\n파리 중심가 호텔에 방을 잡고, 두 달 동안 몽마르트 거리를 밤낮없이 그리기 시작했습니다. \n해가 비치고, 비가 내리는 등 다양한 `몽마르트 대로`를 14점이나 묘사했답니다. "],
["2026-03-26", "박노수 (1927~2013)", "한국화의 1세대 '남정 박노수' 화백의 작품은, 한 편의 서정시를 감상하는 듯합니다.\n대담한 구도와 신선한 색채감으로 격조 높은 내면의 세계를 보여주는 수묵담채화입니다.\n먹으로 먼저 그림을 그리고, 거기에 색을 칠한 것이 수묵담채화이죠.\n그의 호 '남정(藍丁)'에 '남색 남(藍)' 글자가 들어있듯이, 박노수 화백은 짙은 파랑을 진심으로 사랑했습니다.\n청색, 남색, 쪽빛 등 다양하게 불리는 이 색은 화가가 독자적으로 개발한 색으로, 'IKB (인터내셔널 클랭 블루)'라는 고유명사로 국제특허를 받은 색입니다. \n블루 컬러로 수양버들을 묘사한 `류하(柳下)`를 보면 온통 남색의 비가 내리는 듯하고, 여백의 중심에 선 소년이 보름달을 바라봅니다. 외롭지만 당당한 모습이네요.\n배우 이민정 (이병헌's wife)은 박노수 화백의 외손녀이며, 서울 서촌(옥인동)에는 박노수미술관이 있답니다."],
["2026-03-27", "Casper David Friedrich (1774~1840)", "카스퍼 프리드리히'는 독일 낭만주의의 중요한 화가입니다. \n발틱 해안에 인접한 작은 마을에서 태어나, 북부 독일의 거친 자연과 절벽이 있는 인근 뤼겐섬을 보고 자랐습니다.\n북유럽 바다에서 달이 뜨고, 해가 뜨는 극적인 장면을 강렬하면서도 시적으로 연출하였죠.\n자연은 크고 넓게, 인간은 작게 그리면서, 대자연의 경이로움을 담았습니다.\n저 웅장한 풍경을 마주하고 있는 그림 속 인물들은 어떤 표정을 짓고 있을지 궁금해지는 작품들입니다."],
["2026-03-28", "Edouard Manet (1832~1883)", "“풀밭 위의 점심”을 살롱전에 출품한 ‘마네’는 거센 비난을 받았지만, 이 작품으로 자신의 이름을 알리기 시작했습니다. \n하지만 `올랭피아`로 또다시 물의를 일으키죠.\n'고야'에게서 영감을 얻어 '마네'가 그린 작품은, 한국전쟁 때 '피카소'에게까지 작품의 의미가 이어졌습니다.\n몽마르트 근처의 “카페에서” 작품은, 그리다가 맘에 안들었는지 멀쩡한 그림을 칼로 잘라 두 작품으로 나누어 그리기도 했답니다.\n언젠가 ‘드가’가 마네 부부를 그려왔는데, 피아노 치는 아내 부분이 맘에 안든다고 그것도 일부분을 찢어버리기도 했죠.\n마네의 마지막 작품, “폴리 베르제르의 술집`은 1869년 개업하여 아직도 영업중인 극장식 주점입니다. \n맨 왼쪽 술은 'manet 1882'라는 사인과 함께 키핑해두었네요. ㅎㅎ"],
["2026-03-29", "Mendelssohn (1809~1847)", "독일 함부르크의 은행가 집안에서 태어난 작곡가 '멘델스존'은 음악뿐 아니라 미술에도 뛰어난 재능을 가졌답니다. \n그는 20세 때 처음으로 스코틀랜드를 여행했죠. \n비운의 메리여왕이 살았던 에든버러의 홀리루드 궁전을 방문하고, 그곳에서 받은 강렬한 인상을 오선지 열마디에 담았습니다. \n그리고 십여년 후, 그 짧은 멜로디는 40분짜리 대곡으로 완성되었답니다.\n젊은 날 스케치한 고성의 이미지가 `스코틀랜드 교향곡`을 탄생시킨 것이죠.\nhttps://youtu.be/XSA-8hPn9eM\n이후에도 작곡가 '멘델스존'은 스위스와 이탈리아 등 유럽의 여러 곳을 여행하면서 그의 음악을 닮은 많은 수채화를 남겼답니다."],
["2026-03-30", "Toulouse Lautrec (1864~1901)", "유럽의 귀족 집안에서 태어난 ‘로트렉’은, 사고로 불구가 된 뒤 성장을 멈춘 채 파리로 옵니다. \n몽마르트에서 고흐와 세탁부 고뎅, 모델 수잔 발라동 등을 그리며 초상화에 몰두하던 그가, 물랭루즈의 포스터로 유명해진 후에는 본격적으로 ‘검은 눈물’들을 그립니다. \n당시 연예계 톱스타인 물랭루즈의 댄서들이죠.\n먹순이 ‘라 굴뤼’와   폭탄 ‘잔 아브릴’,   어릿광대 ‘샤우 카오’,   가수 ‘이베트’ 그리고 캉캉춤을 추는 ‘에그란틴무용단’까지. \n‘로트렉’은 파리 ‘벨 에포크(Belle Epoque) 시대'의 빨간 풍차 '물랭루즈'에서 캬바레 포스터를 예술작품의 경지까지 끌어올렸답니다."],
["2026-03-31", "장우성 (1912~2005)", "한국화의 대가, 월전 장우성 화백은 강감찬, 김유신, 장보고, 정몽주, 정약용 등 수많은 인물들의 영정을 그렸습니다.\n대표적인 작품이 100원짜리 동전에 있는 이순신 장군의 표준 영정.\n열여덟살에 조선시대 마지막 어진화가인 이당 김은호 화백의 문하에서 한국화를 배우며 이름을 알렸고, 이후 현대적 기법을 조화시켜 신문인화의 장르를 발전시켰답니다.\n전통 수묵화의 깊이를 유지하면서 현대적 감각이 담겨있는 것이 특징이죠.\n만년에는 `아슬아슬` 운전하는 버스 운전수, 노랑머리에 배꼽티를 입은 신세대 여성 `단군 120대손` 등 풍자화를 그리기도 했습니다."],
["2026-04-01", "Eugene de Blaas (1843~1931)", "이탈리아의 화가 '외젠 블라스'는 주로 아름다운 베니스 여인들을 많이 그렸습니다.\n지극히 평범한 소재들이지만 살아있음을 느끼게 하는 흥미로운 작품들입니다.\n특히 젊은이들의 연애 이야기를 휴머니즘을 바탕으로, 특유의 따뜻하고 익살스런 모습으로 그려냈습니다. \n그림 속 여성들의 의상은 19세기 말과 20세기 초 당시 복식의 역사적 사료로도 손색이 없을 만큼 디테일하네요."],
["2026-04-02", "Kees van Dongen (1877~1968)", "네덜란드의 '키스 반 동겐'은 감각적인 여성 초상화로 명성을 얻은, 야수파 화가입니다.\n파리에서 지내던 중, 아내가 딸을 데리고 네덜란드 본가에 간 사이 1차대전이 일어나고 다시 파리로 돌아오지 못해 이산가족이 되고 말았죠. \n혼자 파리를 지키며 몽마르트의 무희를 그리던 반 동겐에게 갑자기 사랑이 다가옵니다. \n파리 패션계의 거물, 마담 자스미. \n그는 '반 동겐'을 파리 사교계에서 가장 잘 나가는 초상화가로 만들어주죠.\n전쟁이 끝난 후, 아내와는 헤어졌지만 파리 패션계 거물과도 오래가진 못했답니다.\n그의 작품에는 야수파다운 화려한 원색과 자유분방한 표현이 가득차있지만 어딘지 긴장과 불안감도 담겨있네요.\n사교계 VIP들을 가장 화려하게 그린 초상화가 '키스 반 동겐'은 이런 말을 했답니다. \n`그림은 가장 아름다운 거짓말이다.`"],
["2026-04-03", "Eugene Boudin (1824~1898)", "항해사의 아들로 태어난 프랑스의 '외젠 부댕'은 어린 시절 직접 배에서 일을 하기도 했습니다. 그래서 바다 풍경이 많죠.\n원래 사실주의 화가였지만 나이 오십이 되면서 그림 스타일을 바꿔 인상파의 선구자 역할을 했답니다. \n어린 '모네'를 야외에 데리고 나가 직접 자연을 보면서 풍경화를 그리라고 권했던 스승이기도 하죠. \n훗날 모네는 그 때의 기억을 이렇게 말합니다. `부댕을 만난 후 나의 두 눈이 비로소 열렸고, 진정으로 자연을 이해하게 되었다`라고.\n'부댕'은 바다에 밝은 햇살을 비추는 하늘도 드라마틱하게 묘사해, '하늘 그림의 왕 King of Skies'라고 불릴 정도였습니다."],
["2026-04-04", "영화와 명화", "몇 년 전 SSG 광고가 '에드워드 호퍼'의 작품을 오마주하여 많은 눈길을 끌었답니다. \n'이미 쓱해놨어요~' 라고 얘기하던 광고였죠.\n스탠리 큐브릭 감독과 크리스토퍼 놀란, 히치콕, 우디 알렌 등 이름난 영화감독들도 영화의 감동적인 '미장센 Mise-en-Scène (화면 구성)'을 연출하기 위해, 화가의 유명 작품에서 영감을 받는 경우가 많이 있습니다.\n가장 많이 오마주되는 화가는 '호퍼'와 '고흐' 등이죠.\n애니메이션 '겨울왕국'도 250년 전 명화에서 한 장면을 빌려왔으며, ‘트루먼쇼’와 ‘나홀로 집에’도 명화의 이미지를 영화 속에 연출해 넣었답니다. \n그렇게 만들어진 영화의 한 장면과 명화 그림을 비교하면서 감상해보세요."],
];










function getImageCount(dateStr) {
    const shortDate = dateStr.replace(/-/g, '').slice(2);
    const imagePath = `./common/images/art/${shortDate}/`;
    return new Promise((resolve) => {
        (async () => {
            let count = 0;
            for (let i = 1; i <= 50; i++) {
                const baseUrl = `${imagePath}${String(i).padStart(3, '0')}`;
                // eslint-disable-next-line no-await-in-loop
                const url = await resolveArtImageUrl(baseUrl);
                if (!url) {
                    resolve(count);
                    return;
                }
                count = i;
            }
            resolve(count);
        })();
    });
}

function showDetail(index) {
    const data = artData[index];

    // 로딩 표시 (이미지 + 번역 모두 완료될 때까지)
    showLoading();

    getImageCount(data[0]).then((imageCount) => {
        const topic = document.querySelector('.popup .wrap .topic');
        const content = document.querySelector('.popup .wrap .content');

        topic.querySelector('h5').textContent = `- ${data[0]} 모닝갤러리 -`;
        topic.querySelector('h5').dataset.ko = `- ${data[0]} 모닝갤러리 -`;
        topic.querySelector('h2').textContent = data[1];
        topic.querySelector('h2').dataset.ko = data[1];
        topic.querySelector('pre').textContent = data[2];
        topic.querySelector('pre').dataset.ko = data[2];

        content.innerHTML = '';

        const target = resolveTargetLang();
        const shouldTranslate = target !== 'ko';
        const signal = shouldTranslate ? startNewPopupTranslationSession() : null;

        // Avoid Korean flashing before translations arrive.
        if (shouldTranslate) {
            topic.style.visibility = 'hidden';
        } else {
            topic.style.visibility = '';
        }

        let loadedCount = 0;
        let imagesReady = imageCount === 0;
        let textReady = !shouldTranslate;
        let loadingClosed = false;

        const tryCloseLoading = () => {
            if (loadingClosed) return;
            if (imagesReady && textReady) {
                loadingClosed = true;
                hideLoading();
            }
        };

        const loadingTimer = setTimeout(() => {
            imagesReady = true;
            tryCloseLoading();
        }, 5000);

        for (let i = 1; i <= imageCount; i++) {
            const div = document.createElement('div');
            const img = document.createElement('img');
            const shortDate = data[0].replace(/-/g, '').slice(2);
            img.alt = '';

            const baseUrl = `./common/images/art/${shortDate}/${String(i).padStart(3, '0')}`;
            // eslint-disable-next-line no-loop-func
            resolveArtImageUrl(baseUrl).then((url) => {
                if (url) img.src = url;
            });

            img.onload = () => {
                loadedCount++;
                if (loadedCount === imageCount) {
                    clearTimeout(loadingTimer);
                    imagesReady = true;
                    tryCloseLoading();
                }
            };

            div.appendChild(img);
            content.appendChild(div);
        }

        // .done 클래스 추가
        const buttons = document.querySelectorAll('.before button');
        buttons.forEach((btn, buttonIndex) => {
            const dataIndex = artData.length - 1 - buttonIndex;
            if (dataIndex === index) {
                btn.classList.add('done');
            }
        });

        document.documentElement.classList.add('popupON');

        if (shouldTranslate) {
            translatePopupNow(target, signal)
                .catch(() => {
                    // Fail open: keep Korean in place
                })
                .finally(() => {
                    textReady = true;
                    topic.style.visibility = '';
                    tryCloseLoading();
                });
        }
    });
}
function distributeCards() {
    const container = document.querySelector('.spread-container');
    const cards = document.querySelectorAll('.card');
    const cardCount = cards.length;

    const containerWidth = container.offsetWidth;
    const containerHeight = container.offsetHeight;
    const centerX = containerWidth / 2;
    const centerY = containerHeight / 2;

    cards.forEach((card, index) => {
        const cardWidth = card.offsetWidth;
        const cardHeight = card.offsetHeight;

        // .letter 카드를 위쪽 중앙에 배치
        if (card.classList.contains('letter')) {
            card.style.left = (centerX - cardWidth / 2) + 'px';
            card.style.top = (centerY - cardHeight / 2) + 'px';
            card.style.transform = `rotate(${getRandomRotation() * 0.3}deg)`;
            card.style.zIndex = 1000;
        } else {
            const baseAngle = (index / cardCount) * Math.PI * 2;
            const angleVariation = (Math.random() - 0.5) * 0.8;
            const angle = baseAngle + angleVariation;
            const distance = 80 + Math.random() * 400;

            const x = centerX + Math.cos(angle) * distance * 2 - cardWidth / 2;
            const y = centerY + Math.sin(angle) * distance * 0.9 - cardHeight / 2 - 60;

            // container 영역을 card의 2% 이상 넘어가지 않도록 제한
            const maxOverflow = cardWidth * 0.02;
            card.style.left = Math.max(-maxOverflow, Math.min(x, containerWidth - cardWidth + maxOverflow)) + 'px';
            card.style.top = Math.max(-maxOverflow, Math.min(y, containerHeight - cardHeight + maxOverflow)) + 'px';
            card.style.transform = `rotate(${getRandomRotation()}deg)`;
            card.style.zIndex = index;
        }
    });
}

$(document).ready(() => {
    distributeCards();

    let resizeTimer;
    $(window).on('resize', () => {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
            distributeCards();
        }, 250);
    });


    document.querySelector('.btnClose').addEventListener('click', () => {
        abortPopupTranslationSession();
        hideLoading();
        const popupWrap = document.querySelector('.popup .wrap');
        if (popupWrap) {
            popupWrap.scrollTop = 0;
        }
        setTimeout(() => {
            document.documentElement.classList.remove('popupON');
        }, 50);
    });

    // showDetail 함수 오버라이드
    const originalShowDetail = window.showDetail;
    window.showDetail = (index) => {
        originalShowDetail(index);
        // DOM 렌더링 후 스크롤 위치 초기화
        setTimeout(() => {
            const popupWrap = document.querySelector('.popup .wrap');
            if (popupWrap) {
                popupWrap.scrollTop = 0;
            }
        }, 0);
    };

});