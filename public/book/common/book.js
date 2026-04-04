(() => {
    const BOOK_PARAM_KEY = "no";
    const BASE_SHARE_URL = "https://ys.re.kr/book";
    const IS_FILE_PROTOCOL = window.location.protocol === "file:";

    const FALLBACK_BOOKS = [
                { "id": "1", "title": "최소한의 선의", "spineImage": "./common/images/book/1_spine.png", "coverImage": "./common/images/book/1_cover.png", "bookSize": "m", "bookLength": "l", "shareLinks": { "seochoEbook": "https://e-book.seocholib.or.kr/content/detail?id=4808954684200&contentType=EB", "seochoLibrary": "https://public.seocholib.or.kr/KeywordSearchResult/%EC%B5%9C%EC%86%8C%ED%95%9C%EC%9D%98%20%EC%84%A0%EC%9D%98", "seoulLibrary": "#", "kyobo": "https://product.kyobobook.co.kr/detail/S000000781228", "aladin": "https://www.aladin.co.kr/shop/wproduct.aspx?ItemId=284700388" } },
        { "id": "2", "title": "멋진 신세계", "spineImage": "./common/images/book/2_spine.png", "coverImage": "./common/images/book/2_cover.png", "bookSize": "m", "bookLength": "", "shareLinks": { "seochoEbook": "https://e-book.seocholib.or.kr/content/detail?id=4808973812103&contentType=EB", "seochoLibrary": "https://public.seocholib.or.kr/KeywordSearchResult/%EB%A9%8B%EC%A7%84%20%EC%8B%A0%EC%84%B8%EA%B3%84", "seoulLibrary": "#", "kyobo": "", "aladin": "" } },
        { "id": "3", "title": "나미야 잡화점의 기적", "spineImage": "./common/images/book/3_spine.png", "coverImage": "./common/images/book/3_cover.png", "bookSize": "m", "bookLength": "", "shareLinks": { "seochoEbook": "#", "seochoLibrary": "https://public.seocholib.or.kr/KeywordSearchResult/%EB%82%98%EB%AF%B8%EC%95%BC%20%EC%9E%A1%ED%99%94%EC%A0%90%EC%9D%98%20%EA%B8%B0%EC%A0%81", "seoulLibrary": "#", "kyobo": "", "aladin": "" } },
    ];
    const FALLBACK_POSTITS = [
        { id: "1", bookId: "1", type: "text", content: "from. 손윤서\n우리가 지녀야 할 최소한의 품위" },{ id: "1", bookId: "2", type: "text", content: "from. 송민주\n이 책은 제목처럼 멋진 신세계가 이런 모습이면 어떨까하며 상상을 담은 소설이다. 인간은 태어날때부터 계급이 정해져있고 그 계급대로 체계적으로 성장하는 유토피아를 꿈꾸는 디스토피아가 신선했다." },{ id: "1", bookId: "3", type: "text", content: "from. 송민주\n나미야 잡화점의 기적은 고민 상담 편지를 통해 서로 다른 사람들의 삶이 이어지는 이야기로, 벽돌책임에도 불구하고 끝까지 재미있게 읽을 수 있었고 몰입감이 높은 소설이었습니다. 나이를 불문하고 누구나 재미있게 읽을 수 있는 따뜻한 이야기라는 생각이 들었습니다. 각기 다른 에피소드들이 따로 진행되는 것처럼 보이지만 결국 하나의 이야기로 연결되는 점이 특히 흥미로웠습니다. 앞에서 읽었던 내용이 뒤에서 다시 이어지며 복선을 발견하는 듯한 재미가 있어 더욱 몰입하게 되었습니다. 또한 작품 속에서 나미야 할아버지가 고민 상담에 매우 진지하게 임하는 모습이 인상 깊었습니다. 누군가의 고민을 듣고 방향을 제시해 주는 일은 결코 쉬운 일이 아니기 때문에, 그 따뜻한 태도와 책임감이 더욱 의미 있게 느껴졌습니다." },
    ];

    let books = [];
    let postits = [];

    let currentBook = null;
    let copyToastTimer = null;

    const bookListEl = document.getElementById("bookList");
    const bookPopupRoot = document.getElementById("bookPopupRoot");
    const shareModalRoot = document.getElementById("shareModalRoot");

    if (!bookListEl || !bookPopupRoot || !shareModalRoot) {
        return;
    }

    const BOOKS_PER_SHELF = 30;

    const renderBookList = () => {
        if (!books.length) {
            bookListEl.innerHTML = "";
            return;
        }

        const shelves = Array.from({ length: Math.ceil(books.length / BOOKS_PER_SHELF) }, (_, index) => {
            const start = index * BOOKS_PER_SHELF;
            const end = start + BOOKS_PER_SHELF;
            return books.slice(start, end);
        });

        const html = shelves
            .map((shelfBooks) => {
                const shelfItems = shelfBooks
                    .map((book) => {
                        const sizeClass = "book-size-" + normalizeTier(book.bookSize);
                        return [
                            '<div class="book-item ' + sizeClass + '">',
                            '  <a href="?no=' + encodeURIComponent(book.id) + '" class="book-link" data-book-id="' + escapeHtml(book.id) + '">',
                            '      <div class="book-cover">',
                            '          <img src="' + escapeHtml(book.spineImage) + '" alt="책등 이미지: ' + escapeHtml(book.title) + '">',
                            "      </div>",
                            "  </a>",
                            "</div>"
                        ].join("\n");
                    })
                    .join("\n");

                return '<div class="book-list">' + shelfItems + "</div>";
            })
            .join("\n");

        bookListEl.innerHTML = html;

        bookListEl.querySelectorAll(".book-link").forEach((link) => {
            link.addEventListener("click", (event) => {
                event.preventDefault();
                const id = event.currentTarget.getAttribute("data-book-id");
                openBookById(id, true);
            });
        });
    };

    const createPopupShell = () => {
        bookPopupRoot.innerHTML = [
            '<div class="book-popup-overlay" id="bookPopupOverlay" aria-hidden="true">',
            '  <div class="book-popup-card" role="dialog" aria-modal="true" aria-label="책 상세 팝업">',
            '      <div class="popup-top-zone">',
            '          <button type="button" class="popup-icon-btn" id="shareButton" aria-label="공유">↗</button>',
            "      </div>",
            '      <div class="popup-cover-zone">',
            '          <img id="popupCoverImage" src="" alt="책 표지">',
            '          <div class="postit-layer" id="postitLayer"></div>',
            "      </div>",
            '      <div class="popup-bottom-zone">',
            '          <button type="button" class="popup-icon-btn" id="closeBookPopupButton" aria-label="닫기">↓</button>',
            "      </div>",
            "  </div>",
            "</div>"
        ].join("\n");
    };

    const createShareModalShell = () => {
        shareModalRoot.innerHTML = [
            '<div class="share-modal-overlay" id="shareModalOverlay" aria-hidden="true">',
            '  <div class="share-modal-card" role="dialog" aria-modal="true" aria-label="링크 공유">',
            '      <div class="copy-link-row" id="copyLinkRow" role="button" tabindex="0" aria-label="해당 링크 복사하기">',
            '          <span class="copy-link-url" id="shareCurrentUrl"></span>',
            '          <button type="button" class="copy-icon-btn" id="copyLinkButton" aria-label="복사하기">⧉</button>',
            "      </div>",
            '      <div class="copy-toast" id="copyToast" aria-live="polite">복사됐습니다.</div>',
            '      <div class="library-links">',
            '          <a href="#" target="_blank" rel="noopener noreferrer" id="linkSeochoEbook">서초 전자도서관</a>',
            '          <a href="#" target="_blank" rel="noopener noreferrer" id="linkSeochoLibrary">서초구 도서관</a>',
            '          <a href="#" target="_blank" rel="noopener noreferrer" id="linkSeoulLibrary">서울 도서관 상세 바로가기</a>',
            '          <a href="#" target="_blank" rel="noopener noreferrer" id="linkKyobo">교보문고</a>',
            '          <a href="#" target="_blank" rel="noopener noreferrer" id="linkAladin">알라딘</a>',
            "      </div>",
            "  </div>",
            '      <div class="modal-close-wrap">',
            '          <button type="button" class="modal-close-btn" id="closeShareModalButton" aria-label="닫기">×</button>',
            "      </div>",
            "</div>"
        ].join("\n");
    };

    const bindGlobalEvents = () => {
        const popupOverlay = document.getElementById("bookPopupOverlay");
        const shareModalOverlay = document.getElementById("shareModalOverlay");
        const closeBookPopupButton = document.getElementById("closeBookPopupButton");
        const shareButton = document.getElementById("shareButton");
        const closeShareModalButton = document.getElementById("closeShareModalButton");
        const copyLinkRow = document.getElementById("copyLinkRow");
        const copyLinkButton = document.getElementById("copyLinkButton");

        if (!popupOverlay || !shareModalOverlay || !closeBookPopupButton || !shareButton || !closeShareModalButton || !copyLinkRow || !copyLinkButton) {
            return;
        }

        closeBookPopupButton.addEventListener("click", () => {
            closeBookPopup(true);
        });

        popupOverlay.addEventListener("click", (event) => {
            if (event.target === popupOverlay) {
                closeBookPopup(true);
            }
        });

        shareButton.addEventListener("click", () => {
            if (!currentBook) {
                return;
            }
            openShareModal(currentBook);
        });

        closeShareModalButton.addEventListener("click", closeShareModal);

        shareModalOverlay.addEventListener("click", (event) => {
            if (event.target === shareModalOverlay) {
                closeShareModal();
            }
        });

        copyLinkRow.addEventListener("click", () => {
            copyCurrentLink();
        });

        copyLinkRow.addEventListener("keydown", (event) => {
            if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                copyCurrentLink();
            }
        });

        copyLinkButton.addEventListener("click", (event) => {
            event.stopPropagation();
            copyCurrentLink();
        });

        window.addEventListener("popstate", () => {
            tryOpenFromQuery();
        });

        document.addEventListener("keydown", (event) => {
            if (event.key === "Escape") {
                if (shareModalOverlay.classList.contains("is-open")) {
                    closeShareModal();
                    return;
                }
                if (popupOverlay.classList.contains("is-open")) {
                    closeBookPopup(false);
                }
            }
        });
    };

    const openBookById = (bookId, pushHistory) => {
        const targetBook = findBookById(bookId);
        if (!targetBook) {
            return;
        }

        currentBook = targetBook;

        const popupOverlay = document.getElementById("bookPopupOverlay");
        const popupCoverImage = document.getElementById("popupCoverImage");
        const postitLayer = document.getElementById("postitLayer");

        if (!popupOverlay || !popupCoverImage || !postitLayer) {
            return;
        }

        popupCoverImage.src = targetBook.coverImage;
        popupCoverImage.alt = "책 표지: " + targetBook.title;

        renderPostits(postitLayer, getPostitsByBookId(targetBook.id));
        popupOverlay.classList.add("is-open");
        popupOverlay.setAttribute("aria-hidden", "false");

        if (pushHistory) {
            updateBookQuery(targetBook.id, true);
        }
    };

    const closeBookPopup = (updateQuery) => {
        const popupOverlay = document.getElementById("bookPopupOverlay");
        if (!popupOverlay) {
            return;
        }

        popupOverlay.classList.remove("is-open");
        popupOverlay.setAttribute("aria-hidden", "true");
        closeShareModal();

        if (updateQuery) {
            updateBookQuery(null, false);
        }
    };

    const openShareModal = (book) => {
        const modalOverlay = document.getElementById("shareModalOverlay");
        if (!modalOverlay) {
            return;
        }

        updateShareUrlText(book);
        bindShareLinks(book.shareLinks || {});
        modalOverlay.classList.add("is-open");
        modalOverlay.setAttribute("aria-hidden", "false");
    };

    const closeShareModal = () => {
        const modalOverlay = document.getElementById("shareModalOverlay");
        if (!modalOverlay) {
            return;
        }
        modalOverlay.classList.remove("is-open");
        modalOverlay.setAttribute("aria-hidden", "true");
        hideCopyToast(true);
    };

    const updateShareUrlText = (book) => {
        const shareCurrentUrl = document.getElementById("shareCurrentUrl");
        if (!shareCurrentUrl) {
            return;
        }
        shareCurrentUrl.textContent = buildShareUrl(book.id);
    };

    const bindShareLinks = (links) => {
        const map = [
            { id: "linkSeochoEbook", key: "seochoEbook" },
            { id: "linkSeochoLibrary", key: "seochoLibrary" },
            { id: "linkSeoulLibrary", key: "seoulLibrary" },
            { id: "linkKyobo", key: "kyobo" },
            { id: "linkAladin", key: "aladin" }
        ];

        map.forEach((item) => {
            const el = document.getElementById(item.id);
            if (!el) {
                return;
            }
            const href = String(links[item.key] || "").trim();
            const isHidden = !href || href === "#";

            if (isHidden) {
                el.style.display = "none";
                el.removeAttribute("href");
                return;
            }

            el.style.display = "block";
            el.href = href;
        });
    };

    const copyCurrentLink = () => {
        if (!currentBook) {
            return;
        }

        const shareUrl = buildShareUrl(currentBook.id);

        copyText(shareUrl).then((copied) => {
            if (copied) {
                showCopyToast();
                return;
            }
            window.prompt("아래 링크를 복사해 주세요.", shareUrl);
        });
    };

    const copyText = async (value) => {
        try {
            await navigator.clipboard.writeText(value);
            return true;
        } catch {
            const fallbackInput = document.createElement("textarea");
            fallbackInput.value = value;
            fallbackInput.setAttribute("readonly", "true");
            fallbackInput.style.position = "fixed";
            fallbackInput.style.top = "-9999px";
            document.body.appendChild(fallbackInput);
            fallbackInput.select();

            let copied = false;
            try {
                copied = document.execCommand("copy");
            } catch {
                copied = false;
            }

            document.body.removeChild(fallbackInput);
            return copied;
        }
    };

    const showCopyToast = () => {
        const toast = document.getElementById("copyToast");
        if (!toast) {
            return;
        }

        hideCopyToast(true);
        toast.classList.add("is-show");
        copyToastTimer = window.setTimeout(() => {
            hideCopyToast(false);
        }, 3000);
    };

    const hideCopyToast = (reset) => {
        const toast = document.getElementById("copyToast");
        if (!toast) {
            return;
        }

        if (copyToastTimer) {
            window.clearTimeout(copyToastTimer);
            copyToastTimer = null;
        }

        if (reset) {
            toast.classList.remove("is-show", "is-hide");
            return;
        }

        toast.classList.remove("is-show");
        toast.classList.add("is-hide");
        window.setTimeout(() => {
            toast.classList.remove("is-hide");
        }, 350);
    };

    const buildShareUrl = (bookId) => {
        const url = new URL(BASE_SHARE_URL);
        url.searchParams.set(BOOK_PARAM_KEY, bookId);
        return url.toString();
    };

    const loadData = () => {
        books = FALLBACK_BOOKS;
        postits = FALLBACK_POSTITS;
    };

    const getPostitsByBookId = (bookId) => {
        return postits.filter((postit) => String(postit.bookId) === String(bookId));
    };

    const renderPostits = (container, postits) => {
        container.innerHTML = postits
            .map((postit) => {
                const tilt = randomTilt();
                if (postit.type === "image") {
                    return `<div class="postit is-image" style="--tilt:${tilt}deg; background-image:url('${escapeHtml(postit.content)}')">image</div>`;
                }

                const text = String(postit.content || "");
                return `<div class="postit" style="--tilt:${tilt}deg;"><div class="postit-text">${escapeHtml(text)}</div></div>`;
            })
            .join("");
    };

    const randomTilt = () => {
        return (Math.random() * 18 - 9).toFixed(2);
    };

    const tryOpenFromQuery = () => {
        const params = getBookParams();
        const bookId = params.get(BOOK_PARAM_KEY);

        if (!bookId) {
            closeBookPopup(false);
            return;
        }

        openBookById(bookId, false);
    };

    const updateBookQuery = (bookId, pushHistory) => {
        if (IS_FILE_PROTOCOL) {
            const params = new URLSearchParams(window.location.hash.replace(/^#/, ""));
            if (bookId) {
                params.set(BOOK_PARAM_KEY, bookId);
            } else {
                params.delete(BOOK_PARAM_KEY);
            }
            window.location.hash = params.toString();
            return;
        }

        const url = new URL(window.location.href);
        if (bookId) {
            url.searchParams.set(BOOK_PARAM_KEY, bookId);
        } else {
            url.searchParams.delete(BOOK_PARAM_KEY);
        }

        const nextUrl = url.pathname + (url.search ? url.search : "") + url.hash;
        if (pushHistory) {
            window.history.pushState({}, "", nextUrl);
        } else {
            window.history.replaceState({}, "", nextUrl);
        }
    };

    const getBookParams = () => {
        if (IS_FILE_PROTOCOL) {
            return new URLSearchParams(window.location.hash.replace(/^#/, ""));
        }
        return new URLSearchParams(window.location.search);
    };

    const findBookById = (bookId) => {
        return books.find((book) => book.id === String(bookId)) || null;
    };

    const normalizeTier = (value) => {
        const normalized = String(value || "").trim().toLowerCase();
        if (normalized === "s" || normalized === "m" || normalized === "l") {
            return normalized;
        }
        return "m";
    };

    const escapeHtml = (value) => {
        return String(value)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    };

    const init = () => {
        loadData();
        renderBookList();
        createPopupShell();
        createShareModalShell();
        bindGlobalEvents();
        tryOpenFromQuery();
    };

    init();
})();
