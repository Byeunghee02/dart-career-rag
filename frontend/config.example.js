// scripts/deploy_frontend.sh 가 배포 시 config.js 를 자동 생성한다.
// 로컬에서 열어 볼 때만 이 파일을 config.js 로 복사해 값을 채운다.
window.APP_CONFIG = {
  apiUrl: 'https://xxxxxxxxxx.execute-api.ap-northeast-2.amazonaws.com/dev',
  region: 'ap-northeast-2',
  userPoolClientId: 'xxxxxxxxxxxxxxxxxxxxxxxxxx',
};
