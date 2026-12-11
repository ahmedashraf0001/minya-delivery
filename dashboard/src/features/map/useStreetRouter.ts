import { useEffect, useState } from 'react';
import { createStreetRouter, type StreetGraphData, type StreetRouter } from './streetRouter';

/** Loads the town's streets once, after the first paint. Without them the map simply shows no trip. */
export function useStreetRouter(): StreetRouter | null {
  const [router, setRouter] = useState<StreetRouter | null>(null);

  useEffect(() => {
    let left = false;
    void (async () => {
      try {
        const res = await fetch('/map/data/street-graph.json');
        if (!res.ok) throw new Error(`street-graph.json ${res.status}`);
        const data = (await res.json()) as StreetGraphData;
        if (!left) setRouter(createStreetRouter(data));
      } catch (err) {
        console.error('Street graph failed to load', err);
      }
    })();
    return () => {
      left = true;
    };
  }, []);

  return router;
}
