import { makeConfig } from '@rsa/shared/vite';

export default makeConfig({
  port: 5173,
  pwa: {
    name: 'Across Assist — Roadside Assistance',
    short: 'Across Assist',
    description: 'Request roadside assistance and track your partner live.',
    theme: '#1363DF',
  },
});
