import { departmentAPI, repAPI } from './api';

const respond = (status, body) => ({
  ok: false,
  status,
  json: async () => JSON.parse(body),
});

beforeEach(() => {
  global.fetch = jest.fn();
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  delete global.fetch;
  jest.restoreAllMocks();
});

test.each([
  ['연결 끊김', () => Promise.reject(new TypeError('Failed to fetch')), '서버와 통신하지 못했습니다. 인터넷 연결을 확인해주세요.'],
  ['JSON 이 아닌 오류 화면', () => Promise.resolve(respond(502, '<html>')), '서버에서 정상 응답을 받지 못했습니다. (HTTP 502)'],
  ['Spring 기본 오류 응답', () => Promise.resolve(respond(500, '{"timestamp":"2026-12-30","status":500,"error":"Internal Server Error"}')), '서버에서 정상 응답을 받지 못했습니다. (HTTP 500)'],
  ['서버가 정한 오류 코드', () => Promise.resolve(respond(401, '{"error":"AUTH_FAILED","message":"다시 로그인해주세요."}')), 'AUTH_FAILED'],
])('%s 때 화면에 쓸 문구를 만든다', async (_, reply, message) => {
  fetch.mockImplementation(reply);

  await expect(repAPI.me()).rejects.toThrow(message);
});

test('부서를 고친 뒤에는 브라우저에 저장된 옛 목록 대신 다른 주소로 새로 읽는다', async () => {
  fetch.mockResolvedValue({ ok: true, status: 200, text: async () => '[]' });

  await departmentAPI.getAll();
  await departmentAPI.update(1, { name: '새 이름' });
  await departmentAPI.getAll();

  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    '/api/departments', '/api/departments/1', expect.stringMatching(/^\/api\/departments\?t=\d+$/),
  ]);
});
