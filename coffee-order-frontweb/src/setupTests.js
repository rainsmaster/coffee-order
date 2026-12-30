import '@testing-library/jest-dom';
import { configure } from '@testing-library/react';

// 느린 장비(NAS 의 Jenkins)에서 시간 초과로 실패하지 않게 기본값(5초, 1초)보다 길게 둔다
jest.setTimeout(60000);
configure({ asyncUtilTimeout: 10000 });

const elementMatches = Element.prototype.matches;
Element.prototype.matches = function matches(selector) {
  if (selector === ':modal') {
    return this instanceof HTMLDialogElement && this.hasAttribute('open');
  }
  return elementMatches.call(this, selector);
};

if (typeof HTMLDialogElement !== 'undefined') {
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function showModal() {
      this.setAttribute('open', '');
    };
  }
  if (!HTMLDialogElement.prototype.show) {
    HTMLDialogElement.prototype.show = function show() {
      this.setAttribute('open', '');
    };
  }
  if (!HTMLDialogElement.prototype.close) {
    HTMLDialogElement.prototype.close = function close() {
      this.removeAttribute('open');
      this.dispatchEvent(new Event('close'));
    };
  }
}
