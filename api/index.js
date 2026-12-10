// Vercel routes every request here (see vercel.json). The API itself is
// TypeScript in src/, compiled to dist/ by `npm run build` before this
// function is bundled.
module.exports = require("../dist/serverless").default;
