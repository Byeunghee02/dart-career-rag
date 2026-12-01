// 배포 시 scripts/deploy_frontend.sh 가 dist/config.js 를 자동으로 만든다.
// 로컬 개발(npm run dev)에서는 이 파일을 public/config.js 로 복사해 쓴다.
//  - mock: true 이면 AWS 없이 가짜 응답으로 화면만 확인한다 (개발 모드에서만 동작).
//  - 실제 API 를 쓰려면 mock 을 지우고 값을 채운다. 단, API 의 CORS 는 CloudFront 주소만 허용하므로
//    로컬(http://localhost:5173)에서는 /chat 호출이 막힌다. 실제 연동 확인은 배포한 주소에서 한다.
window.APP_CONFIG = {
  mock: true,
  apiUrl: 'https://xxxxxxxxxx.execute-api.ap-northeast-2.amazonaws.com/dev',
  region: 'ap-northeast-2',
  userPoolClientId: 'xxxxxxxxxxxxxxxxxxxxxxxxxx',
};
