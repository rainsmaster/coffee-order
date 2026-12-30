// 브라우저 저장소를 막은 기기에서는 localStorage 를 읽는 것만으로 예외가 나 화면이 열리지 않는다.
// 이때는 메모리에 담아 화면을 쓸 수 있게 한다. 새로고침하면 로그인은 다시 해야 한다.
try {
  window.localStorage.getItem('probe');
} catch (error) {
  const values = new Map();
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key) => (values.has(key) ? values.get(key) : null),
      setItem: (key, value) => { values.set(key, String(value)); },
      removeItem: (key) => { values.delete(key); },
    },
  });
}

export {};
