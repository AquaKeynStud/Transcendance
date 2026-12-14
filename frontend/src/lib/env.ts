/**
 * La fausse API (MSW) répond en dev, sauf avec VITE_MSW=off : le front parle alors au vrai back
 * (proxy Vite vers API_PROXY_TARGET, voir vite.config.ts).
 */
export const MOCKED = import.meta.env.DEV && import.meta.env.VITE_MSW !== 'off';
