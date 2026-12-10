import { makeConfig } from '@rsa/shared/vite';

export default makeConfig({
  port: 5176,
  pwa: {
    name: 'Across Assist Chat — AI roadside assistant',
    short: 'AA Chat',
    description: 'Chat with Saathi, the Across Assist AI assistant: report a breakdown, track your partner, talk to an agent.',
    theme: '#0B5C4B',
  },
});
