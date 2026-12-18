import React from 'react';
import * as RN from 'react-native';
import { renderHook, act } from '@testing-library/react-native';

// useWebPageSettle stands in for onMomentumScrollEnd on web (react-native-web never emits it).
// IS_WEB is read at module load, so each platform gets its own isolated copy of lib/pager.

type Pager = typeof import('../lib/pager');

function loadPager(os: 'ios' | 'web'): Pager {
  let mod!: Pager;
  // Share the renderer's React (a second copy has no dispatcher) and react-native, with
  // Platform.OS flipped only while the module evaluates its IS_WEB constant.
  const original = RN.Platform.OS;
  jest.isolateModules(() => {
    jest.doMock('react', () => React);
    jest.doMock('react-native', () => RN);
    (RN.Platform as any).OS = os;
    try {
      mod = require('../lib/pager');
    } finally {
      (RN.Platform as any).OS = original;
    }
  });
  return mod;
}

const scroll = (x: number) => ({ nativeEvent: { contentOffset: { x, y: 0 } } }) as any;

afterEach(() => {
  jest.useRealTimers();
});

describe('useWebPageSettle on native', () => {
  it('returns undefined, so the real momentum event does the job', () => {
    const { useWebPageSettle } = loadPager('ios');
    const onSettle = jest.fn();
    const { result } = renderHook(() => useWebPageSettle(onSettle));
    expect(result.current).toBeUndefined();
  });

  it('PAGER_PAGE_WEB is inert on native', () => {
    expect(loadPager('ios').PAGER_PAGE_WEB).toBeNull();
  });
});

describe('useWebPageSettle on web', () => {
  it('fires once, ~120ms after the last of several rapid scrolls, with the last offset', () => {
    jest.useFakeTimers();
    const { useWebPageSettle } = loadPager('web');
    const onSettle = jest.fn();
    const { result } = renderHook(() => useWebPageSettle(onSettle));
    const onScroll = result.current!;
    expect(typeof onScroll).toBe('function');

    act(() => {
      onScroll(scroll(100));
      jest.advanceTimersByTime(50);
      onScroll(scroll(250));
      jest.advanceTimersByTime(50);
      onScroll(scroll(390));
    });
    // 100ms since the first event, but only just after the last: still scrolling.
    act(() => jest.advanceTimersByTime(119));
    expect(onSettle).not.toHaveBeenCalled();

    act(() => jest.advanceTimersByTime(1));
    expect(onSettle).toHaveBeenCalledTimes(1);
    expect(onSettle.mock.calls[0][0].nativeEvent.contentOffset).toEqual({ x: 390, y: 0 });

    act(() => jest.advanceTimersByTime(1000));
    expect(onSettle).toHaveBeenCalledTimes(1);
  });

  it('calls the latest onSettle, not the one captured when scrolling began', () => {
    jest.useFakeTimers();
    const { useWebPageSettle } = loadPager('web');
    const first = jest.fn();
    const second = jest.fn();
    const { result, rerender } = renderHook<
      ReturnType<Pager['useWebPageSettle']>,
      { cb: typeof first }
    >(({ cb }) => useWebPageSettle(cb), { initialProps: { cb: first } });
    act(() => result.current!(scroll(780)));
    rerender({ cb: second });
    act(() => jest.advanceTimersByTime(120));
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('a pending settle is cancelled on unmount', () => {
    jest.useFakeTimers();
    const { useWebPageSettle } = loadPager('web');
    const onSettle = jest.fn();
    const { result, unmount } = renderHook(() => useWebPageSettle(onSettle));
    act(() => result.current!(scroll(390)));
    unmount();
    act(() => jest.advanceTimersByTime(500));
    expect(onSettle).not.toHaveBeenCalled();
  });

  it('PAGER_PAGE_WEB fills the snap container on web', () => {
    expect(loadPager('web').PAGER_PAGE_WEB).toEqual({ flex: 1 });
  });
});
