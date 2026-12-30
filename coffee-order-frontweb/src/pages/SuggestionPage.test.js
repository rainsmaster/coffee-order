import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import SuggestionPage from './SuggestionPage';
import { suggestionAPI, releaseNoteAPI, adminAPI } from '../services/api';

jest.mock('../services/api', () => ({
  suggestionAPI: {
    getList: jest.fn(),
    getById: jest.fn(),
    getComments: jest.fn(),
    create: jest.fn(),
    delete: jest.fn(),
    updateComment: jest.fn(),
  },
  releaseNoteAPI: {
    getPublished: jest.fn(),
    getById: jest.fn(),
  },
  adminAPI: {
    login: jest.fn(),
    getReleaseNotes: jest.fn(),
    createReleaseNote: jest.fn(),
    updateReleaseNote: jest.fn(),
  },
}));

const suggestion = {
  id: 1,
  title: '접근성 개선 요청',
  content: '모바일에서도 읽기 쉽게 해주세요.',
  author: '홍길동',
  createdAt: '2026-11-10T09:00:00',
  commentCount: 0,
  pinned: false,
  deleted: false,
};

const releaseNote = {
  id: 7,
  version: '2026.11.1',
  title: '허다방 업데이트 안내',
  summary: '게시판 통합 요약',
  content: '새 기능\n업데이트를 건의 게시판에 고정합니다.',
  published: true,
  publishedAt: '2026-11-10T10:00:00',
};

beforeEach(() => {
  localStorage.clear();
  jest.clearAllMocks();
  suggestionAPI.getList.mockResolvedValue({
    pinnedSuggestions: [],
    suggestions: [suggestion],
    currentPage: 0,
    totalPages: 1,
    totalElements: 1,
  });
  suggestionAPI.getById.mockResolvedValue(suggestion);
  suggestionAPI.getComments.mockResolvedValue([]);
  releaseNoteAPI.getPublished.mockResolvedValue([releaseNote]);
  releaseNoteAPI.getById.mockResolvedValue(releaseNote);
});

test('건의 항목을 실제 버튼으로 제공하고 상세 내용을 연다', async () => {
  render(<SuggestionPage releaseNoteId={null} />);

  const item = await screen.findByRole('button', { name: /접근성 개선 요청/ });
  fireEvent.click(item);

  expect(await screen.findByText('모바일에서도 읽기 쉽게 해주세요.')).toBeInTheDocument();
  expect(suggestionAPI.getById).toHaveBeenCalledWith(1);
  expect(suggestionAPI.getComments).toHaveBeenCalledWith(1);
});

const requirePassword = (password) => {
  if (password !== '1234') throw new Error('비밀번호가 일치하지 않습니다.');
};
const confirmPassword = async (password) => {
  const dialog = within(await screen.findByRole('dialog', { name: '비밀번호 확인' }));
  fireEvent.change(dialog.getByPlaceholderText('비밀번호'), { target: { value: password } });
  await act(async () => fireEvent.click(dialog.getByRole('button', { name: '확인' })));
};
const closeAlert = async (message) => {
  fireEvent.click(within((await screen.findByText(message)).closest('dialog')).getByRole('button', { name: '확인' }));
};

test('비밀번호를 틀려도 다시 입력해 삭제할 수 있다', async () => {
  suggestionAPI.delete.mockImplementation(async (id, password) => requirePassword(password));
  render(<SuggestionPage releaseNoteId={null} />);
  fireEvent.click(await screen.findByRole('button', { name: /접근성 개선 요청/ }));
  fireEvent.click(await screen.findByRole('button', { name: '삭제' }));
  await closeAlert('정말 삭제하시겠습니까?');

  await confirmPassword('9999');
  await closeAlert('비밀번호가 일치하지 않습니다.');
  await confirmPassword('1234');

  expect(await screen.findByText('삭제되었습니다.')).toBeInTheDocument();
  expect(suggestionAPI.delete).toHaveBeenLastCalledWith(1, '1234');
});

test('댓글 수정 비밀번호가 틀리면 고친 내용을 둔 채 비밀번호만 다시 입력한다', async () => {
  suggestionAPI.getComments.mockResolvedValue([
    { id: 5, content: '처음 댓글', author: '홍길동', createdAt: '2026-11-10T09:00:00' },
  ]);
  suggestionAPI.updateComment.mockImplementation(async (id, { password }) => requirePassword(password));
  render(<SuggestionPage releaseNoteId={null} />);
  fireEvent.click(await screen.findByRole('button', { name: /접근성 개선 요청/ }));
  const comment = (await screen.findByText('처음 댓글')).closest('.comment-item');
  fireEvent.click(within(comment).getByRole('button', { name: '수정' }));
  await confirmPassword('9999');

  fireEvent.change(await screen.findByDisplayValue('처음 댓글'), { target: { value: '고친 댓글' } });
  fireEvent.click(within(comment).getByRole('button', { name: '수정' }));
  await closeAlert('비밀번호가 일치하지 않습니다.');
  expect(screen.getByDisplayValue('고친 댓글')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('현재 비밀번호'), { target: { value: '1234' } });
  fireEvent.click(within(comment).getByRole('button', { name: '수정' }));

  expect(await screen.findByText('댓글이 수정되었습니다.')).toBeInTheDocument();
  expect(suggestionAPI.updateComment).toHaveBeenLastCalledWith(5, { content: '고친 댓글', author: '홍길동', password: '1234' });
});

test('등록이 끝나기 전에 다시 눌러도 한 건만 등록한다', async () => {
  let finish;
  suggestionAPI.create.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
  render(<SuggestionPage releaseNoteId={null} />);
  fireEvent.click(await screen.findByRole('button', { name: '글쓰기' }));
  fireEvent.change(screen.getByPlaceholderText('제목을 입력하세요'), { target: { value: '제목' } });
  fireEvent.change(screen.getByPlaceholderText('내용을 입력하세요'), { target: { value: '내용' } });
  fireEvent.change(screen.getByPlaceholderText('이름'), { target: { value: '홍길동' } });
  fireEvent.change(screen.getByPlaceholderText('4자 이상'), { target: { value: '1234' } });
  const submit = screen.getByRole('button', { name: '등록' });

  fireEvent.click(submit);
  fireEvent.click(submit);
  await act(async () => finish({ id: 2 }));

  expect(suggestionAPI.create).toHaveBeenCalledTimes(1);
});

test('공개 업데이트를 고정글로 표시하고 필요할 때만 상세를 연다', async () => {
  render(<SuggestionPage releaseNoteId={null} />);

  const item = await screen.findByRole('button', { name: /고정.*업데이트.*허다방 업데이트 안내/ });
  expect(item).toHaveClass('release-item', 'pinned');
  expect(screen.queryByText('업데이트를 건의 게시판에 고정합니다.')).not.toBeInTheDocument();
  fireEvent.click(item);

  expect(await screen.findByRole('dialog', { name: '업데이트' })).toBeInTheDocument();
  expect(screen.getByText('게시판 통합 요약')).toBeInTheDocument();
  expect(screen.getByText('업데이트를 건의 게시판에 고정합니다.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '이 버전의 의견 남기기' }));
  expect(screen.getByPlaceholderText('제목을 입력하세요')).toHaveValue('[2026.11.1] ');
});

test('팝업의 기존 링크가 게시판 상세 모달로 연결된다', async () => {
  render(<SuggestionPage releaseNoteId="7" onReleaseNoteClosed={jest.fn()} />);

  expect(await screen.findByRole('dialog', { name: '업데이트' })).toBeInTheDocument();
  expect(screen.getByText('업데이트를 건의 게시판에 고정합니다.')).toBeInTheDocument();
  expect(releaseNoteAPI.getById).toHaveBeenCalledWith('7');
});

test('업데이트 상세에서 관리자 수정 모달을 연다', async () => {
  render(<SuggestionPage releaseNoteId={null} />);

  fireEvent.click(await screen.findByRole('button', { name: /허다방 업데이트 안내/ }));
  fireEvent.click(await screen.findByRole('button', { name: '관리자 수정' }));

  expect(await screen.findByRole('dialog', { name: '업데이트 수정' })).toBeInTheDocument();
  expect(screen.getByText('업데이트 작성과 수정은 관리자만 할 수 있습니다.')).toBeInTheDocument();
});

test('만료된 관리자 토큰은 제거하고 공개 업데이트를 계속 표시한다', async () => {
  localStorage.setItem('adminToken', 'expired-token');
  adminAPI.getReleaseNotes.mockRejectedValue(new Error('ADMIN_AUTH_FAILED'));
  render(<SuggestionPage releaseNoteId={null} />);

  expect(await screen.findByRole('button', { name: /허다방 업데이트 안내/ })).toBeInTheDocument();
  await waitFor(() => expect(localStorage.getItem('adminToken')).toBeNull());
  expect(adminAPI.getReleaseNotes).toHaveBeenCalledTimes(1);
});
