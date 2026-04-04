import type { Metadata } from "next";

export const metadata: Metadata = {
    title: "요즘사람, 예술을 보다",
    description: "세상의 화가· 작가들의 세상을 구경하세요.",
    openGraph: {
        title: "요즘사람, 예술을 보다",
        description: "세상의 화가· 작가들의 세상을 구경하세요.",
        images: ["https://www.ys.re.kr/art/common/images/meta_art.png"],
        url: "https://www.ys.re.kr/art",
    },
    twitter: {
        card: "summary_large_image",
        title: "요즘사람, 예술을 보다",
        description: "세상의 화가· 작가들의 세상을 구경하세요.",
        images: ["https://www.ys.re.kr/art/common/images/meta_art.png"],
    },
};

export default function ArtPage() {
    return (
        <div style={{ margin: 0 }}>
            <iframe
                src="/art/index.html"
                style={{ width: "100%", height: "100vh", border: "none" }}
            />
        </div>
    );
}
