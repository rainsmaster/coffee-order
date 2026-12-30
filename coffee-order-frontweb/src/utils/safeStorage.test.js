test('저장소를 막은 기기에서는 메모리에 담아 화면이 멈추지 않는다', () => {
  const original = Object.getOwnPropertyDescriptor(window, 'localStorage');
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    get: () => { throw new DOMException('denied', 'SecurityError'); },
  });
  try {
    jest.isolateModules(() => require('./safeStorage'));

    expect(localStorage.getItem('repToken')).toBeNull();
    localStorage.setItem('repToken', 'token');
    expect(localStorage.getItem('repToken')).toBe('token');
    localStorage.removeItem('repToken');
    expect(localStorage.getItem('repToken')).toBeNull();
  } finally {
    delete window.localStorage;
    if (original) Object.defineProperty(window, 'localStorage', original);
  }
});
