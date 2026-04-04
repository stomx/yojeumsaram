import type { Metadata } from "next";
import BookRedirect from "./BookRedirect";

export const metadata: Metadata = {
    title: "요즘사람은 책 읽는 중",
    description: "오(늘)독(서)완(료)! 책에 포스트잇을 참고하세요.",
    openGraph: {
        title: "요즘사람은 책 읽는 중",
        description: "오(늘)독(서)완(료)! 책에 포스트잇을 참고하세요.",
        images: ["https://www.ys.re.kr/lab/archive/common/images/book/meta.png"],
        url: "https://ys.re.kr/book",
    },
    twitter: {
        card: "summary_large_image",
        title: "요즘사람은 책 읽는 중",
        description: "오(늘)독(서)완(료)! 책에 포스트잇을 참고하세요.",
        images: ["https://www.ys.re.kr/lab/archive/common/images/book/meta.png"],
    },
};

export default function BookPage() {
    return <BookRedirect />;
}
