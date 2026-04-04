"use client";

import { useEffect } from "react";

export default function ArtRedirect() {
    useEffect(() => {
        window.location.replace("/lab/archive/art.html");
    }, []);

    return null;
}
