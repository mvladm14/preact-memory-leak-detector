import { useEffect, useState } from "preact/hooks";

export function Clean() {
  const [ticks, setTicks] = useState<number>(0);
  useEffect(() => {
    const id = setInterval(() => setTicks((t) => t + 1), 10);
    return () => clearInterval(id);
  }, []);
  return <p>{ticks}</p>;
}
