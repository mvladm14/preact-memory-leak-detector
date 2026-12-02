import { useEffect, useState } from "preact/hooks";

// Not a component, so not instrumented: the timer is created in this hook's
// scope and reaches the component only through `setTicks`.
function useTicks(): number {
  const [ticks, setTicks] = useState(0);
  useEffect(() => {
    setInterval(() => setTicks((t) => t + 1), 10); // never cleared
  }, []);
  return ticks;
}

export function LeakyHook() {
  const ticks = useTicks();
  return <p>{ticks}</p>;
}
