// 백엔드 API·Cognito 호출. 설정은 런타임 config.js (window.APP_CONFIG) 에서 읽는다.
export const CONFIG = window.APP_CONFIG ?? {};
const API = String(CONFIG.apiUrl ?? '').replace(/\/$/, '');

export class AuthError extends Error {}

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function real() {
  async function call(path, { token, body } = {}) {
    const res = await fetch(`${API}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: token } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    let data = {};
    try { data = await res.json(); } catch { /* 빈 응답 */ }
    if (res.status === 401) throw new AuthError('로그인이 만료되었습니다. 다시 로그인해 주세요.');
    if (!res.ok) throw new ApiError(res.status, data.error || data.message || `HTTP ${res.status}`);
    return data;
  }

  return {
    async login(email, password) {
      const res = await fetch(`https://cognito-idp.${CONFIG.region}.amazonaws.com/`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-amz-json-1.1',
          'X-Amz-Target': 'AWSCognitoIdentityProviderService.InitiateAuth',
        },
        body: JSON.stringify({
          AuthFlow: 'USER_PASSWORD_AUTH',
          ClientId: CONFIG.userPoolClientId,
          AuthParameters: { USERNAME: email, PASSWORD: password },
        }),
      });
      const data = await res.json();
      if (data.ChallengeName === 'NEW_PASSWORD_REQUIRED') {
        throw new Error('임시 비밀번호 상태입니다. scripts/create_test_user.sh 로 영구 비밀번호를 설정하세요.');
      }
      if (!res.ok || !data.AuthenticationResult) {
        const msg = data.__type?.includes('NotAuthorized') ? '이메일 또는 비밀번호가 올바르지 않습니다.' : (data.message || `HTTP ${res.status}`);
        throw new Error(msg);
      }
      return data.AuthenticationResult.IdToken; // 메모리에만 보관 (새로고침하면 다시 로그인)
    },
    health: () => call('/health'),
    chat: (token, question) => call('/chat', { token, body: { question } }),
    feedback: (token, logId, rating) => call('/feedback', { token, body: { logId, rating } }),
  };
}

let clientPromise;
/** 개발 모드에서 config.mock 이 true 면 가짜 API, 아니면 실제 API (배포 빌드에는 mock 코드가 들어가지 않음) */
export function getApi() {
  if (!clientPromise) {
    clientPromise = import.meta.env.DEV && CONFIG.mock
      ? import('./mock.js').then((m) => m.createMockApi())
      : real();
  }
  return clientPromise;
}

export const isMock = Boolean(import.meta.env.DEV && CONFIG.mock);
