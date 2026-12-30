import fs from 'fs';
import path from 'path';
import vm from 'vm';

const source = fs.readFileSync(path.resolve(__dirname, '../public/service-worker.js'), 'utf8');

function createWorker() {
  const listeners = {};
  const cache = {
    put: jest.fn().mockResolvedValue(undefined),
    addAll: jest.fn().mockResolvedValue(undefined)
  };
  const context = vm.createContext({
    self: {
      addEventListener: jest.fn((name, listener) => { listeners[name] = listener; }),
      skipWaiting: jest.fn().mockResolvedValue(undefined),
      clients: { claim: jest.fn().mockResolvedValue(undefined) }
    },
    caches: {
      open: jest.fn().mockResolvedValue(cache),
      match: jest.fn().mockResolvedValue(undefined),
      keys: jest.fn().mockResolvedValue([]),
      delete: jest.fn().mockResolvedValue(true)
    },
    fetch: jest.fn(),
    location: { origin: 'https://heodabang.me' },
    URL,
    Response,
    console: { warn: jest.fn() }
  });
  vm.runInContext(source, context);
  return { context, listeners, cache };
}

function response(cacheControl = null) {
  return {
    ok: true,
    headers: { get: () => cacheControl },
    bodyUsed: false,
    clone: jest.fn(function clone() {
      if (this.bodyUsed) {
        throw new TypeError('Response body is already used');
      }
      return { cached: true };
    })
  };
}

describe('service worker 캐시 갱신', () => {
  test('화면은 항상 서버에서 받고 연결이 끊기면 오프라인 안내를 보여 준다', async () => {
    const { context } = createWorker();
    const networkResponse = response();
    const offlinePage = { offline: true };
    context.caches.match.mockImplementation(async (key) => (key === '/offline.html' ? offlinePage : undefined));
    context.fetch.mockResolvedValueOnce(networkResponse).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const request = { url: 'https://heodabang.me/', method: 'GET' };
    const networkFirstDocument = vm.runInContext('networkFirstDocument', context);

    await expect(networkFirstDocument(request)).resolves.toBe(networkResponse);
    expect(context.fetch).toHaveBeenCalledWith(request, { cache: 'no-store' });
    await expect(networkFirstDocument(request)).resolves.toBe(offlinePage);
  });

  test('메뉴와 부서 목록은 서버 응답을 먼저 쓰고 연결이 끊겼을 때만 저장본을 쓴다', async () => {
    const { context, cache } = createWorker();
    const cachedResponse = { cached: true };
    const networkResponse = response();
    context.caches.match.mockResolvedValue(cachedResponse);
    context.fetch.mockResolvedValueOnce(networkResponse).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const request = { url: 'https://heodabang.me/api/twosome-menus', method: 'GET' };
    const event = { waitUntil: jest.fn() };
    const networkFirstApi = vm.runInContext('networkFirstApi', context);

    await expect(networkFirstApi(request, event)).resolves.toBe(networkResponse);
    await event.waitUntil.mock.calls[0][0];
    expect(context.fetch).toHaveBeenCalledTimes(1);
    expect(cache.put).toHaveBeenCalledWith(request, { cached: true });

    await expect(networkFirstApi(request, event)).resolves.toBe(cachedResponse);
  });

  test('서버가 저장하지 말라고 한 메뉴 사진은 저장하지 않는다', async () => {
    const { context, listeners, cache } = createWorker();
    context.fetch
      .mockResolvedValueOnce(response('no-store'))
      .mockResolvedValueOnce(response('max-age=31536000, public, immutable'));
    const request = {
      url: 'https://heodabang.me/images/twosome/1.jpg.webp?imageVersion=new.jpg', method: 'GET', destination: 'image'
    };
    const load = async () => {
      const event = { request, respondWith: jest.fn(), waitUntil: jest.fn() };
      listeners.fetch(event);
      await event.respondWith.mock.calls[0][0];
      await event.waitUntil.mock.calls[0][0];
    };

    await load();
    expect(cache.put).not.toHaveBeenCalled();
    await load();
    expect(cache.put).toHaveBeenCalledTimes(1);
  });

  test('해시가 포함된 정적 자산은 캐시를 사용하고 POST API는 가로채지 않는다', async () => {
    const { context, listeners } = createWorker();
    const cachedAsset = { cached: true };
    context.caches.match.mockResolvedValue(cachedAsset);
    const assetEvent = {
      request: {
        url: 'https://heodabang.me/static/js/main.9a943929.js',
        method: 'GET',
        destination: 'script',
        mode: 'same-origin'
      },
      respondWith: jest.fn(),
      waitUntil: jest.fn()
    };

    listeners.fetch(assetEvent);
    await expect(assetEvent.respondWith.mock.calls[0][0]).resolves.toBe(cachedAsset);
    expect(context.fetch).not.toHaveBeenCalled();

    const postEvent = {
      request: { url: 'https://heodabang.me/api/orders', method: 'POST' },
      respondWith: jest.fn()
    };
    listeners.fetch(postEvent);
    expect(postEvent.respondWith).not.toHaveBeenCalled();
  });

  test('새 서비스 워커는 이전 버전 캐시를 삭제한다', async () => {
    const { context, listeners } = createWorker();
    context.caches.keys.mockResolvedValue([
      'coffee-order-v1',
      'coffee-order-static-v1',
      'coffee-order-dynamic-v1',
      'coffee-order-static-v2',
      'coffee-order-dynamic-v2',
      'coffee-order-static-v3',
      'coffee-order-dynamic-v3',
      'another-application-cache'
    ]);
    const event = { waitUntil: jest.fn() };

    listeners.activate(event);
    await event.waitUntil.mock.calls[0][0];

    expect(context.caches.delete).toHaveBeenCalledTimes(5);
    expect(context.caches.delete).not.toHaveBeenCalledWith('coffee-order-static-v3');
    expect(context.caches.delete).not.toHaveBeenCalledWith('coffee-order-dynamic-v3');
    expect(context.caches.delete).not.toHaveBeenCalledWith('another-application-cache');
  });
});
