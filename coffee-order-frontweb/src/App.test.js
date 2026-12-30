import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import App from './App';

jest.mock('./services/api', () => ({
  releaseNoteAPI: { latest: async () => null },
  departmentAPI: { getAll: async () => [{ id: 1, name: '부서' }] },
}));
jest.mock('./pages/OrderPage', () => () => '주문 화면 내용');
// 새 배포로 옛 화면 파일이 서버에서 사라져 처음 여는 탭의 파일을 받지 못한 상황
jest.mock('./pages/ManagePage', () => { throw new Error('Loading chunk 731 failed.'); });

test('새 배포로 화면 파일이 사라지면 빈 화면 대신 새로고침을 안내한다', async () => {
  const { container } = render(<App />);
  expect(await screen.findByText('주문 화면 내용')).toBeInTheDocument();

  fireEvent.click([...container.querySelectorAll('.bottom-nav button')]
    .find((button) => button.textContent.includes('설정')));

  expect(await screen.findByText('화면을 불러오지 못했습니다. 새 버전이 배포되었거나 연결이 끊겼을 수 있으니 새로고침해주세요.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '새로고침' })).toBeInTheDocument();
});
