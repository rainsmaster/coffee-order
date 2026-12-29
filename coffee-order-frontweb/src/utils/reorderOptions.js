const hasOptionGroups = (menu) => {
  try {
    return JSON.parse(menu.optionData).groups.length > 0;
  } catch {
    return true; // 메뉴나 옵션 정보를 확인할 수 없으면 옵션 확인을 거친다
  }
};

// 옵션이 없는 메뉴는 variantOpts가 원래 비어 있으므로 누락으로 보지 않는다
export const needsOptionConfirmation = (order, menu) =>
  order?.menuType === 'TWOSOME' && (!order.variantMenuCd || !order.variantOpts) && hasOptionGroups(menu);

const normalizeLabel = (value) => (value || '').trim().toLocaleLowerCase();

export const restoreOptionSelections = (menuOptions, personalOption) => {
  const savedLabels = (personalOption || '')
    .split(/[|/,]/)
    .map(normalizeLabel)
    .filter(Boolean);
  const restored = {};

  for (const group of menuOptions?.groups || []) {
    const options = group.options || [];
    const saved = options.find((option) => savedLabels.includes(normalizeLabel(option.optNm)));
    const selected = saved || options.find((option) => option.defaultOpt);
    if (selected) restored[group.grpCd] = selected.opts;
  }

  return restored;
};
