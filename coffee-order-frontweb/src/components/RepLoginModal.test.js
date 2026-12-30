import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import RepLoginModal from './RepLoginModal';
import { repAPI } from '../services/api';

jest.mock('../services/api', () => ({
  repAPI: {
    login: jest.fn(),
    me: jest.fn(),
    twosomeSession: jest.fn(),
    twosomeCaptcha: jest.fn(),
    twosomeLogin: jest.fn(),
  },
}));

beforeEach(() => {
  jest.clearAllMocks();
  localStorage.clear();
});

test('저장된 대표 토큰이 있어도 항상 PIN부터 입력한다', () => {
  localStorage.setItem('repToken', 'existing-token');
  repAPI.me.mockResolvedValue({ id: 2, name: '김대표', twosomeId: 'saved-id' });

  render(<RepLoginModal rep={{ id: 2, name: '김대표' }} onClose={jest.fn()} onSuccess={jest.fn()} />);

  expect(screen.getByLabelText('PIN (숫자 6자리)')).toBeInTheDocument();
  expect(screen.queryByLabelText('투썸 아이디')).not.toBeInTheDocument();
  expect(repAPI.me).not.toHaveBeenCalled();
  expect(repAPI.twosomeCaptcha).not.toHaveBeenCalled();
});

test('PIN 확인에 성공한 뒤에만 투썸 로그인 단계로 이동한다', async () => {
  repAPI.login.mockResolvedValue({ token: 'new-token' });
  repAPI.twosomeSession.mockResolvedValue({ status: 'EXPIRED' });
  repAPI.me.mockResolvedValue({ id: 2, name: '김대표', twosomeId: 'saved-id' });
  repAPI.twosomeCaptcha.mockResolvedValue({ contextId: 'captcha', imageBase64: 'data:image/png;base64,abc' });

  render(<RepLoginModal rep={{ id: 2, name: '김대표' }} onClose={jest.fn()} onSuccess={jest.fn()} />);
  fireEvent.change(screen.getByLabelText('PIN (숫자 6자리)'), { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('button', { name: '다음' }));

  expect(await screen.findByLabelText('투썸 아이디')).toHaveValue('saved-id');
  expect(repAPI.login).toHaveBeenCalledWith(2, '123456');
  expect(localStorage.getItem('repToken')).toBe('new-token');
});

test('로그인에 실패하고 새 캡차도 받지 못하면 이미 쓴 캡차 그림을 남기지 않는다', async () => {
  repAPI.login.mockResolvedValue({ token: 'new-token' });
  repAPI.twosomeSession.mockResolvedValue({ status: 'EXPIRED' });
  repAPI.me.mockResolvedValue({ id: 2, name: '김대표', twosomeId: 'saved-id' });
  repAPI.twosomeCaptcha.mockResolvedValueOnce({ contextId: 'captcha', imageBase64: 'data:image/png;base64,abc' })
    .mockRejectedValue(new Error('Failed to fetch'));
  repAPI.twosomeLogin.mockResolvedValue({ status: 'FAILED', message: '캡차가 맞지 않습니다.' });
  render(<RepLoginModal rep={{ id: 2, name: '김대표' }} onClose={jest.fn()} onSuccess={jest.fn()} />);
  fireEvent.change(screen.getByLabelText('PIN (숫자 6자리)'), { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('button', { name: '다음' }));
  expect(await screen.findByAltText('자동 입력 방지 문자')).toBeInTheDocument();

  fireEvent.change(screen.getByLabelText('패스워드'), { target: { value: 'test-password' } });
  fireEvent.change(screen.getByLabelText('캡차 입력 (6자리 숫자)'), { target: { value: '111111' } });
  fireEvent.click(screen.getByRole('button', { name: '로그인' }));

  expect(await screen.findByText('캡차가 맞지 않습니다.')).toBeInTheDocument();
  expect(screen.queryByAltText('자동 입력 방지 문자')).not.toBeInTheDocument();
});

test('투썸 연동이 살아 있으면 PIN 확인만으로 끝낸다', async () => {
  repAPI.login.mockResolvedValue({ token: 'new-token' });
  repAPI.twosomeSession.mockResolvedValue({ status: 'ACTIVE' });
  const onSuccess = jest.fn();

  render(<RepLoginModal rep={{ id: 2, name: '김대표' }} onClose={jest.fn()} onSuccess={onSuccess} />);
  fireEvent.change(screen.getByLabelText('PIN (숫자 6자리)'), { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('button', { name: '다음' }));

  await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
  expect(repAPI.twosomeCaptcha).not.toHaveBeenCalled();
});
