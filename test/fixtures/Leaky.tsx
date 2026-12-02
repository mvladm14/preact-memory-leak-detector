import { useEffect, useState } from "preact/hooks";

export default function Leaky() {
  const [ticks, setTicks] = useState(0);
  useEffect(() => {
    // Never cleared: the timer keeps this component alive forever.
    setInterval(() => setTicks((t) => t + 1), 10);
  }, []);
  return <p>{ticks}</p>;
}
