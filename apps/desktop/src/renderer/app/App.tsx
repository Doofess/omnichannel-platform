import { useState } from 'react';
import { Providers } from './Providers';
import { Shell } from './Shell';
import type { Section } from './routes';

// Task 7 puts the auth screens (on the Backdrop) in front of this and feeds `me` and the unread count in.
export function App() {
  const [section, setSection] = useState<Section>('calendar');
  return (
    <Providers>
      <Shell section={section} onSection={setSection}>
        <h1>GymBro</h1>
      </Shell>
    </Providers>
  );
}
