import { useEffect, useRef } from "preact/hooks";

export const LeakyListener = () => {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    // Never removed. The listener only reads a ref, so it reaches the
    // component through the render function's scope alone.
    window.addEventListener("resize", () => ref.current?.focus());
  }, []);
  return <p ref={ref}>Listening</p>;
};
