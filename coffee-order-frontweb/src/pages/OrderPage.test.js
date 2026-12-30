import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import OrderPage from './OrderPage';
import { orderAPI, repAPI, teamAPI, twosomeMenuAPI, twosomeStoreAPI } from '../services/api';

let mockDepartmentId = 1;
jest.mock('../context/DepartmentContext', () => ({
  useDepartment: () => ({ selectedDepartmentId: mockDepartmentId }),
}));

jest.mock('../services/api', () => ({
  teamAPI: { getAll: jest.fn() },
  orderAPI: {
    getToday: jest.fn(),
    getLatestByTeam: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
  },
  twosomeMenuAPI: { getAll: jest.fn() },
  twosomeStoreAPI: {
    getStoreInfo: jest.fn(),
    getMenuOptions: jest.fn(),
    getAvailableOptions: jest.fn(),
    resolveVariant: jest.fn(),
    getMenuCustomOptions: jest.fn(),
  },
  repAPI: {
    list: jest.fn(),
    me: jest.fn(),
    twosomeSession: jest.fn(),
    repAddToCart: jest.fn(),
    login: jest.fn(),
    twosomeCaptcha: jest.fn(),
    twosomeLogin: jest.fn(),
  },
}));

const menu = {
  id: 11,
  menuCd: '10191489',
  menuNm: '디카페인 콜드브루',
  midCd: '10',
  salesPsblQty: 10,
};

const options = {
  menuCd: '10191489',
  parsed: true,
  groups: [
    {
      grpCd: '011', grpNm: '온도', required: false,
      options: [{ opts: '011I', optNm: '아이스', defaultOpt: true }],
    },
    {
      grpCd: '020', grpNm: '사이즈', required: false,
      options: [
        { opts: '020R', optNm: '레귤러', defaultOpt: true },
        { opts: '020L', optNm: '라지', defaultOpt: false },
      ],
    },
    {
      grpCd: '042', grpNm: '원두', required: false,
      options: [{ opts: '042D', optNm: '디카페인', defaultOpt: true }],
    },
    {
      grpCd: '051', grpNm: '컵 선택', required: true,
      options: [
        { opts: '051T', optNm: '일회용컵', defaultOpt: false },
        { opts: '051E', optNm: '머그컵', defaultOpt: false },
      ],
    },
  ],
};

const legacyOrder = {
  id: 1100,
  teamId: 128,
  teamName: '박대표',
  menuName: '디카페인 콜드브루',
  twosomeMenuId: 11,
  twosomeMenuCode: '10191489',
  menuType: 'TWOSOME',
  personalOption: '아이스/라지',
  orderDate: '2026-11-04',
  variantMenuCd: null,
  variantOpts: null,
};

const noOptionMenu = {
  id: 12, menuCd: '41391135', menuNm: '그릭요거트 0% 베리', midCd: '10', saleAmt: 5900, salesPsblQty: -1,
  optionData: '{"menuCd":"41391135","parsed":true,"groups":[]}',
};

const noOptionOrder = {
  ...legacyOrder, menuName: '그릭요거트 0% 베리', twosomeMenuId: 12, twosomeMenuCode: '41391135',
  personalOption: null, variantMenuCd: '41391135',
};

const openNoOptionReorder = async (menuItem = noOptionMenu) => {
  twosomeMenuAPI.getAll.mockResolvedValue({ '샐러드/기타': [menuItem] });
  orderAPI.getLatestByTeam.mockResolvedValue(noOptionOrder);
  const view = render(<OrderPage />);
  await selectMember();
  fireEvent.click(await screen.findByRole('button', { name: '다시 주문' }));
  expect(screen.getByText('아래 내용으로 주문하시겠습니까?')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '주문하기' }));
  return view;
};

const selectMember = async (name = '박대표') => {
  fireEvent.click(await screen.findByRole('combobox', { name: '주문자 이름 선택' }));
  fireEvent.click(await screen.findByRole('option', { name }));
};

const openLegacyReorder = async () => {
  render(<OrderPage />);
  await selectMember();
  fireEvent.click(await screen.findByRole('button', { name: '다시 주문' }));
  expect(screen.getByText('이전 주문에 일부 옵션 정보가 없습니다. 현재 메뉴에서 옵션을 확인한 후 주문해주세요.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '옵션 확인' }));
};

beforeEach(() => {
  jest.clearAllMocks();
  localStorage.clear();
  mockDepartmentId = 1;
  teamAPI.getAll.mockResolvedValue([{ id: 128, name: '박대표' }]);
  twosomeMenuAPI.getAll.mockResolvedValue({ 커피: [menu] });
  orderAPI.getToday.mockResolvedValue([]);
  orderAPI.getLatestByTeam.mockResolvedValue(legacyOrder);
  orderAPI.create.mockImplementation(async (order) => ({
    ...order,
    id: 999,
    menuType: 'TWOSOME',
    twosomeMenuCode: '10191489',
  }));
  twosomeStoreAPI.getStoreInfo.mockResolvedValue({ ordTime: '00:00 ~ 23:59' });
  twosomeStoreAPI.getMenuOptions.mockResolvedValue(options);
  twosomeStoreAPI.getAvailableOptions.mockResolvedValue([]);
  twosomeStoreAPI.resolveVariant.mockResolvedValue({
    variantMenuCd: '10191496', variantMenuNm: '디카페인 콜드브루 라지', price: 5300,
  });
  twosomeStoreAPI.getMenuCustomOptions.mockResolvedValue({ hasCustom: false, qtyItems: [], choiceGroups: [] });
  repAPI.list.mockResolvedValue([{ id: 3, name: '박대표', twosomeStatus: 'ACTIVE' }]);
  repAPI.repAddToCart.mockResolvedValue({
    success: 1,
    failed: 0,
    results: [{ menuCd: '10191489', menuNm: '디카페인 콜드브루', success: true, message: null }],
  });
});

test('옵션 코드가 없는 과거 주문은 바로 저장하지 않고 복원된 옵션 확인 후 장바구니에 담는다', async () => {
  await openLegacyReorder();

  expect(await screen.findByText(/이전 주문에 저장되지 않은 옵션이 있어/)).toBeInTheDocument();
  expect(twosomeStoreAPI.getMenuOptions).toHaveBeenCalledWith('10191489', '10');
  expect(orderAPI.create).not.toHaveBeenCalled();
  expect(repAPI.repAddToCart).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: '아이스' })).toHaveClass('selected');
  expect(screen.getByRole('button', { name: '라지' })).toHaveClass('selected');
  expect(screen.getByRole('button', { name: '레귤러' })).not.toHaveClass('selected');
  expect(screen.getByRole('button', { name: '일회용컵' })).not.toHaveClass('selected');

  fireEvent.click(screen.getByRole('button', { name: '확인' }));
  fireEvent.click(screen.getByRole('button', { name: '일회용컵' }));
  await waitFor(() => expect(twosomeStoreAPI.resolveVariant).toHaveBeenCalledWith(
    '10191489', ['011I', '020L', '042D', '051T']));

  fireEvent.click(await screen.findByRole('button', { name: '투썸 장바구니 담기 (박대표 계정)' }));

  expect(await screen.findByText(/실제 투썸 장바구니 반영: 성공 1건/)).toBeInTheDocument();
  expect(orderAPI.create).toHaveBeenCalledWith(expect.objectContaining({
    teamId: 128,
    variantMenuCd: '10191496',
    variantOpts: '011I,020L,042D,051T',
    personalOption: '아이스 | 라지 | 디카페인 | 일회용컵',
  }));
  expect(repAPI.repAddToCart).toHaveBeenCalledWith(3, [expect.objectContaining({
    orderId: 999,
    menuCd: '10191489',
    midCd: '10',
    variantMenuCd: '10191496',
    opts: ['011I', '020L', '042D', '051T'],
  })]);
});

test('과거 주문의 옵션 조회에 실패하면 주문서나 장바구니에 저장하지 않는다', async () => {
  twosomeStoreAPI.getMenuOptions.mockResolvedValue(null);

  await openLegacyReorder();

  expect(await screen.findByText('이전 주문의 옵션을 불러오지 못했습니다. 잠시 후 다시 시도해주세요.')).toBeInTheDocument();
  expect(orderAPI.create).not.toHaveBeenCalled();
  expect(repAPI.repAddToCart).not.toHaveBeenCalled();
});

test('옵션이 없는 메뉴는 옵션 확인 없이 바로 다시 주문한다', async () => {
  await openNoOptionReorder();

  expect(await screen.findByText(/실제 투썸 장바구니 반영: 성공 1건/)).toBeInTheDocument();
  expect(orderAPI.create).toHaveBeenCalledWith(expect.objectContaining({
    twosomeMenuId: 12, variantMenuCd: '41391135', variantOpts: null,
  }));
});

test('장바구니 담기에 실패하면 오류 코드 대신 사유를 보여준다', async () => {
  repAPI.repAddToCart.mockRejectedValue(
    Object.assign(new Error('TWOSOME_INTEGRATION_ERROR'), { detail: '투썸 서버에 연결하지 못했습니다.' }));
  await openNoOptionReorder();

  expect(await screen.findByText(/장바구니 담기에 실패했습니다: 투썸 서버에 연결하지 못했습니다\./)).toBeInTheDocument();
});

test('품절된 메뉴는 다시 주문하지 않는다', async () => {
  await openNoOptionReorder({ ...noOptionMenu, salesPsblQty: 0 });

  expect(await screen.findByText('이전 메뉴는 현재 품절입니다. 다른 메뉴를 선택해주세요.')).toBeInTheDocument();
  expect(orderAPI.create).not.toHaveBeenCalled();
});

test('판매 목록에서 빠진 메뉴는 다시 주문하지 않는다', async () => {
  orderAPI.getLatestByTeam.mockResolvedValue({ ...legacyOrder, twosomeMenuId: 99, variantMenuCd: 'SEASON-H', variantOpts: '010H,020R' });
  render(<OrderPage />);
  await selectMember();
  fireEvent.click(await screen.findByRole('button', { name: '다시 주문' }));
  fireEvent.click(screen.getByRole('button', { name: '주문하기' }));

  expect(await screen.findByText('현재 판매 메뉴에서 이전 메뉴를 찾을 수 없습니다. 메뉴를 직접 선택해주세요.')).toBeInTheDocument();
  expect(orderAPI.create).not.toHaveBeenCalled();
});

test('화면을 연 뒤 다른 기기에서 주문했으면 바꿀지 추가할지 먼저 묻는다', async () => {
  twosomeMenuAPI.getAll.mockResolvedValue({ '샐러드/기타': [noOptionMenu] });
  orderAPI.getLatestByTeam.mockResolvedValue(noOptionOrder);
  render(<OrderPage />);
  await selectMember();
  fireEvent.click(await screen.findByRole('button', { name: '다시 주문' }));
  orderAPI.getToday.mockResolvedValue([{ ...legacyOrder, id: 1200 }]);
  fireEvent.click(screen.getByRole('button', { name: '주문하기' }));

  expect(await screen.findByRole('button', { name: '메뉴 변경' })).toBeInTheDocument();
  expect(orderAPI.create).not.toHaveBeenCalled();
});

test.each([
  ['응답이 없으면', new TypeError('Failed to fetch')],
  ['서버 오류면', Object.assign(new Error('HTTP error! status: 502'), { status: 502 })],
])('저장 %s 오늘 주문을 다시 읽고 내역 확인을 안내한다', async (name, failure) => {
  orderAPI.create.mockImplementation(async () => {
    orderAPI.getToday.mockResolvedValue([{ ...noOptionOrder, id: 1300 }]); // 서버에는 저장된 상태
    throw failure;
  });
  await openNoOptionReorder();

  expect(await screen.findByText('주문이 저장됐는지 확인하지 못했습니다. 내역을 확인하고, 주문이 없을 때만 다시 주문해주세요.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '확인' }));
  fireEvent.click(screen.getByRole('button', { name: '다시 주문' }));
  fireEvent.click(screen.getByRole('button', { name: '주문하기' }));
  expect(await screen.findByRole('button', { name: '메뉴 변경' })).toBeInTheDocument();
  expect(orderAPI.create).toHaveBeenCalledTimes(1);
});

test('주문은 저장됐는데 대표 목록을 확인하지 못하면 등록 창 대신 결과를 안내한다', async () => {
  repAPI.list.mockResolvedValueOnce([{ id: 3, name: '박대표', twosomeStatus: 'ACTIVE' }]).mockRejectedValue(new Error('조회 실패'));
  await openNoOptionReorder();

  expect(await screen.findByText(/대표 목록을 확인하지 못해 실제 투썸 장바구니에는 담지 않았습니다/)).toBeInTheDocument();
  expect(orderAPI.create).toHaveBeenCalledTimes(1);
  expect(repAPI.repAddToCart).not.toHaveBeenCalled();
});

test('화면에 보인 대표와 다른 대표만 남았으면 바로 담지 않고 대표를 확인받는다', async () => {
  repAPI.list
    .mockResolvedValueOnce([{ id: 3, name: '박대표', twosomeStatus: 'ACTIVE' }])
    .mockResolvedValue([{ id: 4, name: '김대리', twosomeStatus: 'ACTIVE' }]);
  await openNoOptionReorder();

  const confirm = await screen.findByRole('button', { name: '선택한 대표 장바구니에 담기' });
  expect(repAPI.repAddToCart).not.toHaveBeenCalled();
  fireEvent.click(confirm);
  await waitFor(() => expect(repAPI.repAddToCart).toHaveBeenCalledWith(4, expect.any(Array)));
});

test.each([
  ['대표가 한 명이면 버튼에 보인 대표에게 담는다', 1, /박대표의 실제 투썸 장바구니 반영: 성공 1건/],
  ['대표를 골라야 하면 새 부서의 대표를 묻지 않는다', 2, /팀 주문서만 유지합니다/],
])('저장하는 동안 부서를 바꿨을 때 %s', async (_, repCount, message) => {
  repAPI.list.mockImplementation(async (departmentId) => (departmentId === 1
    ? [{ id: 3, name: '박대표', twosomeStatus: 'ACTIVE' }, { id: 4, name: '김대리', twosomeStatus: 'ACTIVE' }].slice(0, repCount)
    : [{ id: 5, name: '다른 부서 대표', twosomeStatus: 'ACTIVE' }]));
  let finish;
  orderAPI.create.mockImplementation((order) => new Promise((resolve) => {
    finish = () => resolve({ ...order, id: 999, menuType: 'TWOSOME', twosomeMenuCode: '41391135' });
  }));
  const { rerender } = await openNoOptionReorder();
  await waitFor(() => expect(orderAPI.create).toHaveBeenCalledTimes(1));
  mockDepartmentId = 2;
  rerender(<OrderPage />);
  await waitFor(() => expect(repAPI.list).toHaveBeenLastCalledWith(2));
  await act(async () => { finish(); });

  expect(await screen.findByText(message)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '선택한 대표 장바구니에 담기' })).not.toBeInTheDocument();
});

test('저장하는 동안 고른 다음 사람은 지우지 않는다', async () => {
  teamAPI.getAll.mockResolvedValue([{ id: 128, name: '박대표' }, { id: 129, name: '다음 사람' }]);
  let finish;
  orderAPI.create.mockImplementation((order) => new Promise((resolve) => { finish = () => resolve({ ...order, id: 999 }); }));
  await openNoOptionReorder();
  await waitFor(() => expect(orderAPI.create).toHaveBeenCalledTimes(1));
  orderAPI.getLatestByTeam.mockResolvedValue(null);
  await selectMember('다음 사람');
  await act(async () => { finish(); });

  await waitFor(() => expect(repAPI.list.mock.calls.length).toBeGreaterThan(1));
  expect(screen.getByRole('combobox', { name: '주문자 이름 선택' })).toHaveTextContent('다음 사람');
});

test('투썸에 옵션 조합을 확인하지 못해도 고른 옵션 그대로 주문서에 저장한다', async () => {
  twosomeStoreAPI.resolveVariant.mockRejectedValue(
    Object.assign(new Error('TWOSOME_INTEGRATION_ERROR'), { detail: '투썸 서버 호출 중 네트워크 오류가 발생했습니다.', status: 400 }));
  await openLegacyReorder();
  fireEvent.click(await screen.findByRole('button', { name: '확인' }));
  fireEvent.click(screen.getByRole('button', { name: '일회용컵' }));
  await waitFor(() => expect(twosomeStoreAPI.resolveVariant).toHaveBeenCalled());
  await act(async () => {});
  fireEvent.click(await screen.findByRole('button', { name: '투썸 장바구니 담기 (박대표 계정)' }));

  await waitFor(() => expect(orderAPI.create).toHaveBeenCalledWith(expect.objectContaining({
    personalOption: '아이스 | 라지 | 디카페인 | 일회용컵', variantOpts: '011I,020L,042D,051T', variantMenuCd: null,
  })));
  // 비어 있는 변형 코드는 서버가 담을 때 옵션으로 확인한다
  await waitFor(() => expect(repAPI.repAddToCart).toHaveBeenCalledWith(3, [
    expect.objectContaining({ opts: ['011I', '020L', '042D', '051T'], variantMenuCd: null }),
  ]));
});

test('먼저 누른 메뉴의 옵션이 늦게 와도 마지막에 고른 메뉴로 주문한다', async () => {
  twosomeMenuAPI.getAll.mockResolvedValue({ 커피: [menu, noOptionMenu] });
  let finishFirst;
  twosomeStoreAPI.getMenuOptions.mockImplementation((menuCd) => (menuCd === menu.menuCd
    ? new Promise((resolve) => { finishFirst = () => resolve(options); })
    : Promise.resolve({ menuCd, parsed: true, groups: [] })));
  orderAPI.getLatestByTeam.mockResolvedValue(null);
  render(<OrderPage />);
  await selectMember();
  fireEvent.click(await screen.findByRole('button', { name: '커피 (2)' }));
  fireEvent.click(await screen.findByRole('radio', { name: /디카페인 콜드브루/ }));
  fireEvent.click(await screen.findByRole('radio', { name: /그릭요거트/ }));
  await act(async () => { finishFirst(); });
  fireEvent.click(await screen.findByRole('button', { name: '투썸 장바구니 담기 (박대표 계정)' }));

  await waitFor(() => expect(orderAPI.create).toHaveBeenCalledWith(expect.objectContaining({
    twosomeMenuId: 12, variantMenuCd: '41391135', personalOption: null,
  })));
});

test.each([
  ['연결 끊김', new TypeError('Failed to fetch'), 'rep-token'],
  ['로그인 만료', new Error('AUTH_FAILED'), null],
])('저장된 대표 로그인은 서버가 만료라고 답할 때만 지운다: %s', async (name, error, expected) => {
  localStorage.setItem('repToken', 'rep-token');
  repAPI.me.mockRejectedValue(error);
  repAPI.twosomeSession.mockRejectedValue(error);
  render(<OrderPage />);
  await screen.findByRole('combobox', { name: '주문자 이름 선택' });
  await act(async () => {});

  expect(localStorage.getItem('repToken')).toBe(expected);
});

test('로그인한 대표는 PIN을 바꾸거나 이 기기에서 로그아웃할 수 있다', async () => {
  localStorage.setItem('repToken', 'rep-token');
  repAPI.me.mockResolvedValue({ id: 3, name: '박대표' });
  repAPI.twosomeSession.mockResolvedValue({ status: 'ACTIVE' });
  render(<OrderPage />);

  fireEvent.click(await screen.findByText('대표·장바구니 정보 (1명)'));
  expect(await screen.findByText('박대표 대표로 로그인됨')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'PIN 변경' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '대표 로그아웃' }));

  expect(await screen.findByText('대표 로그아웃되었습니다. 투썸 연동은 유지됩니다.')).toBeInTheDocument();
  expect(localStorage.getItem('repToken')).toBeNull();
  expect(screen.queryByText('박대표 대표로 로그인됨')).not.toBeInTheDocument();
});

test('PIN 이 없는 대표가 로그인하면 안내를 대표 등록 창보다 앞에 띄운다', async () => {
  repAPI.list.mockResolvedValue([{ id: 3, name: '박대표', twosomeStatus: 'NONE' }]);
  repAPI.login.mockRejectedValue(new Error('PIN_NOT_SET'));
  await openNoOptionReorder();
  fireEvent.click(await screen.findByRole('button', { name: '로그인하기' }));
  fireEvent.change(await screen.findByPlaceholderText('PIN 입력'), { target: { value: '123456' } });
  fireEvent.click(await screen.findByRole('button', { name: '로그인' }));

  const notice = await screen.findByText('대표 등록에서 본인 팀원을 선택하고 PIN을 생성해주세요.');
  const setup = screen.getByRole('heading', { name: '대표 등록 및 PIN 생성' });
  expect(repAPI.login).toHaveBeenCalledWith(3, '123456'); // 대표 목록이 늦게 와도 입력한 PIN 은 남는다
  // 함께 열린 창은 문서에서 뒤에 있는 것이 위에 보인다
  expect(setup.compareDocumentPosition(notice)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
});

test('투썸 로그인에 실패하고 새 캡차도 받지 못하면 실패 사유를 알리고 이미 쓴 캡차를 남기지 않는다', async () => {
  repAPI.list.mockResolvedValue([{ id: 3, name: '박대표', twosomeStatus: 'NONE' }]);
  repAPI.login.mockResolvedValue({ token: 'rep-token' });
  repAPI.me.mockResolvedValue({ id: 3, name: '박대표', twosomeId: 'saved' });
  repAPI.twosomeSession.mockResolvedValue({ status: 'NONE' });
  repAPI.twosomeCaptcha.mockResolvedValueOnce({ contextId: 'captcha', imageBase64: 'data:image/png;base64,abc' })
    .mockRejectedValue(new Error('Failed to fetch'));
  repAPI.twosomeLogin.mockResolvedValue({ status: 'FAILED', message: '캡차가 맞지 않습니다.' });
  await openNoOptionReorder();
  fireEvent.click(await screen.findByRole('button', { name: '로그인하기' }));
  fireEvent.change(await screen.findByPlaceholderText('PIN 입력'), { target: { value: '123456' } });
  fireEvent.click(await screen.findByRole('button', { name: '로그인' }));

  await screen.findByAltText('캡차');
  fireEvent.change(screen.getByPlaceholderText('패스워드'), { target: { value: 'secret' } });
  const answer = screen.getByPlaceholderText('이미지의 숫자 6자리 입력');
  fireEvent.change(answer, { target: { value: '111111' } });
  fireEvent.click(screen.getByRole('button', { name: '로그인' }));

  expect(await screen.findByText('캡차를 불러오지 못했습니다.')).toBeInTheDocument();
  expect(screen.getByText('캡차가 맞지 않습니다.')).toBeInTheDocument();
  expect(screen.queryByAltText('캡차')).not.toBeInTheDocument();
  expect(answer).toHaveValue('');

  fireEvent.click(screen.getByRole('button', { name: '확인' }));
  repAPI.twosomeCaptcha.mockReturnValue(new Promise(() => {}));
  fireEvent.click(screen.getByRole('button', { name: '캡차 새로고침' }));
  expect(await screen.findByText('캡차 로딩 중...')).toBeInTheDocument();
});

test('메뉴를 변경하면 기존 음료를 장바구니에서 뺀 결과를 함께 보여준다', async () => {
  orderAPI.getToday.mockResolvedValue([{ ...legacyOrder, id: 1200 }]);
  orderAPI.update.mockResolvedValue({ cartNotice: "박대표 장바구니에서 '디카페인 콜드브루' 1개를 뺐습니다." });
  await openNoOptionReorder();
  fireEvent.click(await screen.findByRole('button', { name: '메뉴 변경' }));

  expect(await screen.findByText("박대표 장바구니에서 '디카페인 콜드브루' 1개를 뺐습니다.")).toBeInTheDocument();
  expect(orderAPI.update).toHaveBeenCalledWith(1200, expect.objectContaining({ twosomeMenu: { id: 12 } }));
  expect(orderAPI.create).not.toHaveBeenCalled();
});

test.each([
  [Object.assign(new Error('이미 취소된 주문입니다.'), { status: 409 }), '이미 취소된 주문입니다.'],
  [new TypeError('Failed to fetch'), '주문 변경 결과를 확인하지 못했습니다. 주문 내역과 실제 장바구니를 확인해주세요.'],
])('메뉴 변경에 실패하면 목록을 다시 읽고 안내한다: %s', async (error, message) => {
  orderAPI.getToday.mockResolvedValue([{ ...legacyOrder, id: 1200 }]);
  orderAPI.update.mockRejectedValue(error);
  await openNoOptionReorder();
  orderAPI.getToday.mockClear();
  fireEvent.click(await screen.findByRole('button', { name: '메뉴 변경' }));

  expect(await screen.findByText(message)).toBeInTheDocument();
  expect(orderAPI.getToday).toHaveBeenCalledTimes(1);
});

test('체크한 퍼스널 옵션의 기본값과 코드가 주문서와 장바구니에 전달된다', async () => {
  const drizzleChoices = ['많이', '보통', '적게'].map((label, index) => ({
    choiceKey: `9004-10-${(index + 1) * 10}`,
    label: `드리즐${label}`,
    price: 800,
    chgYn: 'N',
    deposit: 0,
    grpCd: '9004',
    typeAddCd: '10',
    cstmAddCd: '10',
    typeChgCd: '20',
    cstmChgCd: `${(index + 1) * 10}`,
  }));
  const caramel = {
    groupKey: '9004-10',
    name: '카라멜드리즐',
    toggleable: true,
    defaultChoiceKey: '9004-10-20',
    displayPrice: 800,
    choices: drizzleChoices,
  };
  twosomeStoreAPI.getMenuCustomOptions.mockResolvedValue({
    menuCd: '10191496',
    hasCustom: true,
    qtyItems: [],
    choiceGroups: [caramel],
    categories: [{ categoryKey: '9004', categoryName: '드리즐', qtyItems: [], choiceGroups: [caramel] }],
  });

  render(<OrderPage />);
  await selectMember();
  await screen.findByText('최근 주문');
  fireEvent.change(screen.getByPlaceholderText(/메뉴 검색/), {
    target: { value: '디카페인' },
  });
  fireEvent.click(await screen.findByRole('radio', { name: /디카페인 콜드브루/ }));
  fireEvent.click(await screen.findByRole('button', { name: '일회용컵' }));
  fireEvent.click(await screen.findByRole('button', { name: /퍼스널 옵션 \(선택\)/ }));
  fireEvent.click(screen.getByRole('button', { name: '드리즐' }));
  fireEvent.click(screen.getByRole('checkbox', { name: '카라멜드리즐' }));

  expect(screen.getByRole('radio', { name: '드리즐보통' })).toBeChecked();
  expect(screen.getByText(/예상 가격:/)).toHaveTextContent('예상 가격: 6,100원');
  const summary = screen.getByLabelText('주문 요약');
  expect(summary).toHaveTextContent('디카페인 콜드브루');
  expect(summary).toHaveTextContent('6,100원');
  expect(summary).toHaveTextContent('박대표 대표의 투썸 장바구니');
  fireEvent.click(screen.getByRole('button', { name: '초기화' }));
  expect(screen.queryByRole('radio', { name: '드리즐보통' })).not.toBeInTheDocument();
  expect(screen.getByRole('checkbox', { name: '카라멜드리즐' })).not.toBeChecked();
  expect(screen.getByRole('button', { name: '초기화' })).toBeDisabled();
  expect(screen.getByText(/예상 가격:/)).toHaveTextContent('예상 가격: 5,300원');
  expect(summary).toHaveTextContent('5,300원');
  expect(summary).not.toHaveTextContent('드리즐보통');

  fireEvent.click(screen.getByRole('checkbox', { name: '카라멜드리즐' }));
  expect(screen.getByRole('radio', { name: '드리즐보통' })).toBeChecked();
  expect(screen.getByText(/예상 가격:/)).toHaveTextContent('예상 가격: 6,100원');
  fireEvent.click(screen.getByRole('button', { name: '투썸 장바구니 담기 (박대표 계정)' }));

  expect(await screen.findByText(/실제 투썸 장바구니 반영: 성공 1건/)).toBeInTheDocument();
  const createdOrder = orderAPI.create.mock.calls[0][0];
  expect(JSON.parse(createdOrder.cstmInfo)).toEqual([expect.objectContaining({
    MENU_CD: '10191496',
    CSTM_GRP_CD: '9004',
    TYPE_ADD_CD: '10',
    CSTM_ADD_CD: '10',
    TYPE_CHG_CD: '20',
    CSTM_CHG_CD: '20',
    CSTM_ORD_CNT: 1,
    CSTM_ORD_AMT: 800,
  })]);
  expect(createdOrder.personalOption).toContain('카라멜드리즐 드리즐보통');
  const cartItems = repAPI.repAddToCart.mock.calls[0][1];
  expect(cartItems[0].cstmInfo).toHaveLength(1);
  expect(cartItems[0].cstmInfo[0]).toEqual(expect.objectContaining({
    CSTM_CHG_CD: '20',
    CSTM_ORD_CNT: 1,
    CSTM_ORD_AMT: 800,
  }));
});

test('퍼스널 옵션 로딩과 빈 상태가 주문 버튼 앞의 같은 영역에 표시된다', async () => {
  let resolveCustom;
  twosomeStoreAPI.getMenuCustomOptions.mockReturnValue(new Promise((resolve) => {
    resolveCustom = resolve;
  }));

  render(<OrderPage />);
  await selectMember();
  await screen.findByText('최근 주문');
  fireEvent.change(screen.getByPlaceholderText(/메뉴 검색/), { target: { value: '디카페인' } });
  fireEvent.click(await screen.findByRole('radio', { name: /디카페인 콜드브루/ }));
  fireEvent.click(await screen.findByRole('button', { name: '일회용컵' }));

  const loading = await screen.findByText('퍼스널 옵션을 불러오는 중…');
  const statusArea = loading.closest('.custom-accordion');
  const orderButton = screen.getByRole('button', { name: '투썸 장바구니 담기 (박대표 계정)' });
  expect(orderButton.previousElementSibling).toBe(statusArea);

  resolveCustom({ menuCd: '10191496', hasCustom: false, qtyItems: [], choiceGroups: [], categories: [] });

  const empty = await screen.findByText('퍼스널 옵션 없음');
  expect(empty.closest('.custom-accordion')).toBe(statusArea);
  expect(orderButton.previousElementSibling).toBe(statusArea);
});

test('퍼스널 옵션 조회 실패 후 재시도하면 정상 옵션으로 전환된다', async () => {
  twosomeStoreAPI.getMenuCustomOptions
    .mockRejectedValueOnce(new Error('일시적 네트워크 오류'))
    .mockResolvedValueOnce({ menuCd: '10191496', hasCustom: true, qtyItems: [], choiceGroups: [], categories: [] });

  render(<OrderPage />);
  await selectMember();
  await screen.findByText('최근 주문');
  fireEvent.change(screen.getByPlaceholderText(/메뉴 검색/), { target: { value: '디카페인' } });
  fireEvent.click(await screen.findByRole('radio', { name: /디카페인 콜드브루/ }));
  fireEvent.click(await screen.findByRole('button', { name: '일회용컵' }));

  expect(await screen.findByText('퍼스널 옵션을 불러오지 못했습니다.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));

  expect(await screen.findByRole('button', { name: /퍼스널 옵션 \(선택\)/ })).toBeInTheDocument();
  expect(twosomeStoreAPI.getMenuCustomOptions).toHaveBeenCalledTimes(2);
});

const openNoOptionMenu = async (item) => {
  twosomeMenuAPI.getAll.mockResolvedValue({ 음료: [item] });
  twosomeStoreAPI.getMenuOptions.mockResolvedValue({ menuCd: item.menuCd, parsed: true, groups: [] });
  render(<OrderPage />);
  fireEvent.click(await screen.findByRole('button', { name: '음료 (1)' }));
  fireEvent.click(await screen.findByRole('radio', { name: new RegExp(item.menuNm) }));
};

test.each([
  { saleAmt: 4000, defaultMenuCd: null, expectedPrice: '4,000원', expectedCode: 'BASE-MENU' },
  { saleAmt: 5800, defaultMenuCd: 'DEFAULT-VARIANT', expectedPrice: '5,800원', expectedCode: 'DEFAULT-VARIANT' },
])('옵션이 없는 메뉴는 매장 가격과 기본 코드를 즉시 사용한다', async ({ saleAmt, defaultMenuCd, expectedPrice, expectedCode }) => {
  await openNoOptionMenu({
    id: 90, menuCd: 'BASE-MENU', menuNm: '기본 음료', midCd: '02', saleAmt, defaultMenuCd, salesPsblQty: -1,
  });

  await waitFor(() => expect(screen.getByLabelText('주문 요약')).toHaveTextContent(expectedPrice));
  expect(twosomeStoreAPI.resolveVariant).not.toHaveBeenCalled();
  expect(twosomeStoreAPI.getMenuCustomOptions).toHaveBeenCalledWith(expectedCode);
});

test('가격을 확인할 수 없는 메뉴는 대기 대신 가격 정보 없음으로 표시한다', async () => {
  twosomeStoreAPI.resolveVariant.mockRejectedValue(new Error('가격 조회 실패'));
  await openNoOptionMenu({
    id: 91, menuCd: 'UNKNOWN-PRICE', menuNm: '가격 미확인 음료', midCd: '02', saleAmt: null,
    defaultMenuCd: 'DEFAULT-VARIANT', salesPsblQty: -1,
  });

  await waitFor(() => expect(screen.getByLabelText('주문 요약')).toHaveTextContent('가격 정보 없음'));
  expect(screen.queryByText('가격 확인 중…')).not.toBeInTheDocument();
});

test.each(['아메리칸노', '아메리칸호'])('공식 메뉴 이름과 다른 표기로 아메리칸노를 검색할 수 있다', async (query) => {
  twosomeMenuAPI.getAll.mockResolvedValue({
    커피: [{ id: 100, menuCd: '10100001', menuNm: '아메리칸노', midCd: '01', saleAmt: 4700, salesPsblQty: -1 }],
    '디카페인 커피': [{ id: 101, menuCd: '10100001', menuNm: '디카페인 아메리칸노', midCd: '17', saleAmt: 5200, salesPsblQty: -1 }],
  });
  render(<OrderPage />);

  fireEvent.change(await screen.findByPlaceholderText(/메뉴 검색/), { target: { value: query } });

  expect(await screen.findByText('검색 결과 (2건)')).toBeInTheDocument();
  expect(screen.getByRole('radio', { name: '아메리칸노' })).toBeInTheDocument();
  expect(screen.getByRole('radio', { name: '디카페인 아메리칸노' })).toBeInTheDocument();
});

test.each([
  ['카페라떼', ['카페 라떼', '디카페인 카페 라떼']],
  ['카페 라테', ['카페 라떼', '디카페인 카페 라떼']],
  ['디카페인 라떼', ['디카페인 카페 라떼']], // 이름 사이에 다른 낱말이 있어도
  ['아이스 바닐라라떼', ['바닐라 라떼'], true], // 온도는 이름이 아니라 옵션이다
  ['아이스박스', ['떠먹는 아이스박스']], // 이름에 있으면 온도로 보지 않는다
  ['딸기 아이스크림', []], // 아이스크림은 온도가 아니다
  ['핫', []], // 온도만 넣으면 전체 메뉴를 보여주지 않는다
])('띄어쓰기와 표기가 다르거나 온도를 붙여도 맞는 메뉴만 찾는다: %s', async (query, expected, isTemperatureIgnored = false) => {
  const named = (menuNm, index) => ({ id: 300 + index, menuCd: `S-${index}`, menuNm, midCd: '01', saleAmt: 5200, salesPsblQty: -1 });
  twosomeMenuAPI.getAll.mockResolvedValue({
    커피: ['카페 라떼', '바닐라 라떼', '디카페인 카페 라떼'].map(named),
    디저트: ['떠먹는 아이스박스', '선물 박스', '딸기 생크림 케이크'].map((menuNm, index) => named(menuNm, 9 + index)),
  });
  render(<OrderPage />);

  fireEvent.change(await screen.findByPlaceholderText(/메뉴 검색/), { target: { value: query } });

  expect(await screen.findByText(`검색 결과 (${expected.length}건)`)).toBeInTheDocument();
  expected.forEach((name) => expect(screen.getByRole('radio', { name })).toBeInTheDocument());
  expect(screen.queryAllByText('음료 온도는 메뉴를 고른 뒤 옵션에서 선택해주세요.')).toHaveLength(isTemperatureIgnored ? 1 : 0);
});

test('카테고리 메뉴는 스크롤 감지 지점에 머물러도 다음 묶음을 계속 연다', async () => {
  const originalObserver = global.IntersectionObserver;
  const observers = [];
  global.IntersectionObserver = jest.fn((callback) => {
    const observer = { callback, observe: jest.fn(), disconnect: jest.fn() };
    observers.push(observer);
    return observer;
  });

  try {
    const menus = Array.from({ length: 30 }, (_, index) => ({
      ...menu,
      id: 200 + index,
      menuCd: `TEST-${index}`,
      menuNm: `테스트 메뉴 ${index + 1}`,
    }));
    twosomeMenuAPI.getAll.mockResolvedValue({ 커피: menus });
    const { container } = render(<OrderPage />);

    fireEvent.click(await screen.findByRole('button', { name: '커피 (30)' }));
    await waitFor(() => expect(container.querySelectorAll('.twosome-card')).toHaveLength(12));
    expect(screen.queryByRole('button', { name: /메뉴 더보기/ })).not.toBeInTheDocument();
    await screen.findByTestId('menu-scroll-sentinel');
    await waitFor(() => expect(observers).toHaveLength(1));

    act(() => observers[0].callback([{ isIntersecting: true }]));

    await waitFor(() => expect(container.querySelectorAll('.twosome-card')).toHaveLength(24));
    await waitFor(() => expect(observers).toHaveLength(2));
    expect(observers[0].disconnect).toHaveBeenCalled();

    act(() => observers[1].callback([{ isIntersecting: true }]));

    await waitFor(() => expect(container.querySelectorAll('.twosome-card')).toHaveLength(30));
    expect(screen.queryByTestId('menu-scroll-sentinel')).not.toBeInTheDocument();
  } finally {
    global.IntersectionObserver = originalObserver;
  }
});

test('켜 둔 화면도 10분마다 메뉴를 다시 읽어 품절을 보여주고 펼쳐 둔 목록은 접지 않는다', async () => {
  jest.useFakeTimers();
  const originalObserver = global.IntersectionObserver;
  let openNextBatch;
  global.IntersectionObserver = jest.fn((callback) => {
    openNextBatch = () => callback([{ isIntersecting: true }]);
    return { observe: jest.fn(), disconnect: jest.fn() };
  });

  try {
    const menus = Array.from({ length: 30 }, (_, index) => ({
      ...menu, id: 200 + index, menuCd: `TEST-${index}`, menuNm: `테스트 메뉴 ${index + 1}`,
    }));
    twosomeMenuAPI.getAll.mockResolvedValueOnce({ 커피: menus })
      .mockResolvedValue({ 커피: menus.map((item) => ({ ...item, salesPsblQty: 0 })) });
    const { container } = render(<OrderPage />);
    fireEvent.click(await screen.findByRole('button', { name: '커피 (30)' }));
    act(() => openNextBatch());
    expect(container.querySelectorAll('.twosome-card')).toHaveLength(24);
    expect(screen.queryByText('품절')).not.toBeInTheDocument();

    await act(async () => { jest.advanceTimersByTime(10 * 60 * 1000); });

    expect(screen.getAllByText('품절')).toHaveLength(24);
  } finally {
    global.IntersectionObserver = originalObserver;
    jest.useRealTimers();
  }
});

test.each([
  ['품절되면', [{ ...menu, salesPsblQty: 0 }]],
  ['목록에서 빠지면', []],
])('고른 메뉴가 주문 전에 %s 주문하지 않고 알린다', async (_, latest) => {
  jest.useFakeTimers();
  try {
    twosomeMenuAPI.getAll.mockResolvedValueOnce({ 커피: [menu] }).mockResolvedValue({ 커피: latest });
    render(<OrderPage />);
    await selectMember();
    fireEvent.click(await screen.findByRole('button', { name: '커피 (1)' }));
    fireEvent.click(await screen.findByRole('radio', { name: menu.menuNm }));
    fireEvent.click(await screen.findByRole('button', { name: '머그컵' }));

    await act(async () => { jest.advanceTimersByTime(10 * 60 * 1000); });
    fireEvent.click(screen.getByRole('button', { name: '투썸 장바구니 담기 (박대표 계정)' }));

    expect(await screen.findByText('고른 메뉴가 품절됐거나 판매가 끝났습니다. 다른 메뉴를 선택해주세요.')).toBeInTheDocument();
    expect(orderAPI.create).not.toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});

test('팀원과 메뉴를 불러오지 못했다가 메뉴만 다시 읽으면 메뉴 오류 안내만 지운다', async () => {
  jest.useFakeTimers();
  try {
    teamAPI.getAll.mockRejectedValue(new Error('조회 실패'));
    twosomeMenuAPI.getAll.mockRejectedValueOnce(new Error('조회 실패')).mockResolvedValue({ 커피: [menu] });
    render(<OrderPage />);
    expect(await screen.findByText('팀원 정보를 불러오지 못했습니다. 메뉴 정보를 불러오지 못했습니다.')).toBeInTheDocument();

    await act(async () => { jest.advanceTimersByTime(10 * 60 * 1000); });

    expect(screen.getByRole('button', { name: '커피 (1)' })).toBeInTheDocument();
    expect(screen.getByText('팀원 정보를 불러오지 못했습니다.')).toBeInTheDocument();
  } finally {
    jest.useRealTimers();
  }
});
