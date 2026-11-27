// 동네 미리보기 — 서버
// 지금은 public/ 폴더의 화면 파일만 보여 준다. API는 다음 단계에서 붙인다.
const path = require('path');
const express = require('express');

const app = express();
const PORT = Number(process.env.PORT) || 3000;

// 화면 파일 (public/index.html 등)
app.use(express.static(path.join(__dirname, 'public')));

app.listen(PORT, () => {
  console.log(`동네 미리보기 서버가 켜졌어요: http://localhost:${PORT}`);
});
