import type { Metadata } from "next";

export const metadata: Metadata = {
    title: "요즘사람은 책 읽는 중",
    description: "오(늘)독(서)완(료)! 책에 포스트잇을 참고하세요.",
    openGraph: {
        title: "요즘사람은 책 읽는 중",
        description: "오(늘)독(서)완(료)! 책에 포스트잇을 참고하세요.",
        images: ["https://www.ys.re.kr/book/common/images/book/meta.png"],
        url: "https://www.ys.re.kr/book",
    },
    twitter: {
        card: "summary_large_image",
        title: "요즘사람은 책 읽는 중",
        description: "오(늘)독(서)완(료)! 책에 포스트잇을 참고하세요.",
        images: ["https://www.ys.re.kr/book/common/images/book/meta.png"],
    },
};

export default function BookPage() {
    return (
        <div style={{ margin: 0 }}>
            <iframe
                src="/book/index.html"
                style={{ width: "100%", height: "100vh", border: "none" }}
            />
        </div>
    );
}
