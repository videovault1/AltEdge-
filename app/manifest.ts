import type { MetadataRoute } from 'next';

// "Add to Home Screen" install info.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'AltEdge',
    short_name: 'AltEdge',
    description: 'Streak and matchup driven alt-line picks for the NBA, NFL and NHL',
    start_url: '/picks',
    display: 'standalone',
    background_color: '#0a0e13',
    theme_color: '#0a0e13',
    icons: [
      { src: '/brand/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/brand/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/brand/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
