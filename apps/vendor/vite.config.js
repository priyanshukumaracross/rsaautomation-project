import { makeConfig } from '@rsa/shared/vite';

export default makeConfig({
  port: 5174,
  pwa: {
    name: 'Across Assist Partner',
    short: 'AA Partner',
    description: 'Receive, dispatch and complete Across Assist roadside cases.',
    theme: '#0B1220',
  },
});
