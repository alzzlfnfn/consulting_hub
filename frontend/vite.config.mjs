import { defineConfig } from 'vite';

// Where the screen sends its requests. By default the backend on this computer. With AX_API_TARGET set to the
// server's address (npm run dev:server) the screen opened at localhost works on the server's data: the browser only
// opens the microphone on localhost or https, so this is how a recording is made straight into the server.
const local = 'http://127.0.0.1:8000';
const target = process.env.AX_API_TARGET || local;
// The server accepts changes only from its own address, so requests passed on to it say they come from there.
const api = target === local ? target : {target, changeOrigin: true, headers: {origin: new URL(target).origin}};

// The browser tab says which data the screen is on, so the server screen and the test screen are not mixed up.
// Only while developing on this computer: the app built for the server keeps its plain title, and so does a copy
// started with start.sh somewhere else (AX_PLAIN_TITLE), where there is only the one set of data.
const label = {name: 'ax-data-label', apply: 'serve', transformIndexHtml: html => html.replace(/<title>(.*?)<\/title>/, process.env.AX_PLAIN_TITLE ? '<title>$1</title>' : target === local ? '<title>$1 (시험용)</title>' : '<title>$1 (서버 데이터)</title>')};

// Links sent to other people (survey, review, feedback) carry the server's address from every screen opened on this
// computer, the test screen included: the answers belong on the server. The app built for the server uses its own address.
const server = process.env.AX_SHARE_ORIGIN || (target === local ? 'http://10.10.49.123:8080' : new URL(target).origin);

export default defineConfig(({command}) => ({plugins: [label], define: {__AX_SHARE_ORIGIN__: JSON.stringify(command === 'serve' ? server : '')}, server: {proxy: {'/api': api}}}));
