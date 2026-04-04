"use client";

import { Suspense, useEffect } from "react";
import { useSearchParams } from "next/navigation";

function BookRedirectInner() {
    const searchParams = useSearchParams();

    useEffect(() => {
        const no = searchParams.get("no");
        const destination = no
            ? `/lab/archive/book.html?no=${encodeURIComponent(no)}`
            : "/lab/archive/book.html";
        window.location.replace(destination);
    }, [searchParams]);

    return null;
}

export default function BookRedirect() {
    return (
        <Suspense>
            <BookRedirectInner />
        </Suspense>
    );
}
