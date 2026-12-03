import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Gamepad2, Sliders, ListFilter, LogOut, X } from 'lucide-react';

const MobileFloatingGameMenu = ({
  game,
  isEmulator,
  rawType,
  needRotate,
  containerDim,
  onToggleControls,
  onOpenRomSelector,
  onCloseGame,
  netplayInfo,
  onNetplaySync
}) => {
  const [showMenu, setShowMenu] = useState(false);
  const [isIdle, setIsIdle] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  // 容器可用宽高（已考虑 needRotate 90度 CSS 旋转状态）
  const containerW = needRotate ? containerDim.h : containerDim.w;
  const containerH = needRotate ? containerDim.w : containerDim.h;

  const buttonSize = 44; // 悬浮球尺寸
  const padding = 12;

  // 初始位置：默认右上角
  const [pos, setPos] = useState(() => ({
    x: Math.max(padding, (needRotate ? containerDim.h : containerDim.w) - buttonSize - padding),
    y: padding + 6
  }));

  // 实时位置 Ref，便于全局 Touch 事件无延迟读取
  const posRef = useRef(pos);
  posRef.current = pos;

  const openTimestampRef = useRef(0);
  const idleTimerRef = useRef(null);

  // 容器尺寸或方向变化时，自动校正边界
  useEffect(() => {
    setPos(prev => {
      const clampedX = Math.min(Math.max(padding, prev.x), containerW - buttonSize - padding);
      const clampedY = Math.min(Math.max(padding, prev.y), containerH - buttonSize - padding);
      return { x: clampedX, y: clampedY };
    });
  }, [containerW, containerH]);

  // 闲置 2.8 秒后半透明微缩
  const resetIdleTimer = useCallback(() => {
    setIsIdle(false);
    if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    idleTimerRef.current = setTimeout(() => {
      setIsIdle(true);
    }, 2800);
  }, []);

  useEffect(() => {
    resetIdleTimer();
    return () => {
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
    };
  }, [resetIdleTimer]);

  const dragStartData = useRef({
    touchX: 0,
    touchY: 0,
    posX: 0,
    posY: 0,
    hasMoved: false
  });

  // 触摸开始：挂载 window 级别事件监听器，避免手指快速滑动移出小球时事件丢失
  const handleTouchStart = (e) => {
    e.stopPropagation();
    resetIdleTimer();
    const touch = e.touches ? e.touches[0] : e;
    dragStartData.current = {
      touchX: touch.clientX,
      touchY: touch.clientY,
      posX: posRef.current.x,
      posY: posRef.current.y,
      hasMoved: false
    };

    setIsDragging(true);

    const handleWindowTouchMove = (moveEvent) => {
      const curTouch = moveEvent.touches ? moveEvent.touches[0] : moveEvent;
      if (!curTouch) return;
      if (moveEvent.cancelable) moveEvent.preventDefault();

      const dx = curTouch.clientX - dragStartData.current.touchX;
      const dy = curTouch.clientY - dragStartData.current.touchY;

      if (Math.hypot(dx, dy) > 6) {
        dragStartData.current.hasMoved = true;
      }

      let nextX, nextY;
      if (needRotate) {
        // 90度顺时针旋转：屏幕 dy 对应容器内部 local X 方向，屏幕 -dx 对应容器内部 local Y 方向
        nextX = dragStartData.current.posX + dy;
        nextY = dragStartData.current.posY - dx;
      } else {
        nextX = dragStartData.current.posX + dx;
        nextY = dragStartData.current.posY + dy;
      }

      const clampedX = Math.min(Math.max(padding, nextX), containerW - buttonSize - padding);
      const clampedY = Math.min(Math.max(padding, nextY), containerH - buttonSize - padding);

      setPos({ x: clampedX, y: clampedY });
    };

    const handleWindowTouchEnd = () => {
      window.removeEventListener('touchmove', handleWindowTouchMove, { capture: true });
      window.removeEventListener('touchend', handleWindowTouchEnd, { capture: true });
      window.removeEventListener('touchcancel', handleWindowTouchEnd, { capture: true });
      window.removeEventListener('mousemove', handleWindowTouchMove, { capture: true });
      window.removeEventListener('mouseup', handleWindowTouchEnd, { capture: true });

      setIsDragging(false);

      if (!dragStartData.current.hasMoved) {
        // 判定为纯点击事件：打开悬浮控制菜单
        openTimestampRef.current = Date.now();
        setShowMenu(true);
        setIsIdle(false);
      } else {
        // 判定为拖拽：自动磁贴吸附到最近的左侧或右侧屏幕边缘
        const currentX = posRef.current.x;
        const isCloserToLeft = currentX < (containerW - buttonSize) / 2;
        const targetX = isCloserToLeft ? padding : containerW - buttonSize - padding;
        setPos(prev => ({
          x: targetX,
          y: prev.y
        }));
        resetIdleTimer();
      }
    };

    window.addEventListener('touchmove', handleWindowTouchMove, { capture: true, passive: false });
    window.addEventListener('touchend', handleWindowTouchEnd, { capture: true });
    window.addEventListener('touchcancel', handleWindowTouchEnd, { capture: true });
    window.addEventListener('mousemove', handleWindowTouchMove, { capture: true });
    window.addEventListener('mouseup', handleWindowTouchEnd, { capture: true });
  };

  // 背景点击：加入 350ms 防幽灵点击拦截，避免移动端 touchEnd 后瞬发 click 导致弹窗刚弹出就关闭
  const handleBackdropClick = (e) => {
    if (Date.now() - openTimestampRef.current < 350) return;
    setShowMenu(false);
  };

  const isLeftDocked = pos.x <= padding + 4;
  const isRightDocked = pos.x >= containerW - buttonSize - padding - 4;

  const showControlsBtn = isEmulator && rawType !== 'J2ME' && rawType !== 'JAR';

  return (
    <>
      {/* 1. 悬浮菜单圆形小按钮 (采用 GPU transform 保证 60fps 丝滑拖拽) */}
      <div
        onTouchStart={handleTouchStart}
        onMouseDown={handleTouchStart}
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          transform: `translate3d(${pos.x}px, ${pos.y}px, 0)`,
          width: `${buttonSize}px`,
          height: `${buttonSize}px`,
          zIndex: 9999
        }}
        className={`touch-none select-none flex items-center justify-center rounded-full cursor-pointer ${
          isDragging ? 'scale-110 opacity-100 shadow-2xl' : 'transition-transform duration-300'
        } ${
          !isDragging && isIdle
            ? `opacity-40 scale-85 ${isLeftDocked ? '-translate-x-2' : isRightDocked ? 'translate-x-2' : ''}`
            : 'opacity-90 shadow-xl active:scale-95'
        }`}
      >
        <div className="w-full h-full rounded-full bg-black/60 dark:bg-black/75 backdrop-blur-2xl border border-white/30 shadow-lg flex items-center justify-center text-white ring-1 ring-white/10">
          <Gamepad2 size={22} className="drop-shadow text-indigo-300" />
        </div>
      </div>

      {/* 2. 点击展开的高斯模糊控制菜单弹窗 (顶级 z-index 保证在 iframe 之上绝对显示) */}
      {showMenu && (
        <div 
          className="absolute inset-0 z-[10000] bg-black/70 backdrop-blur-md flex items-center justify-center p-4 animate-in fade-in duration-200 select-none"
          onClick={handleBackdropClick}
        >
          <div 
            className="w-full max-w-[290px] rounded-3xl bg-white/95 dark:bg-[#1C1C1E]/95 backdrop-blur-2xl border border-black/10 dark:border-white/15 shadow-2xl p-5 animate-in zoom-in-95 duration-200 text-gray-900 dark:text-white"
            onClick={(e) => e.stopPropagation()}
          >
            {/* 头部：游戏名称与关闭按钮 */}
            <div className="flex items-center justify-between gap-2 pb-3 mb-3 border-b border-black/5 dark:border-white/10">
              <div className="min-w-0 flex-1">
                <h3 className="font-black text-sm text-gray-900 dark:text-white truncate">
                  {game?.name || '当前游戏'}
                </h3>
                <span className="inline-block mt-0.5 text-[9px] font-black uppercase tracking-wider text-indigo-500 dark:text-indigo-400 bg-indigo-500/10 px-2 py-0.5 rounded-full border border-indigo-500/20">
                  {isEmulator ? `${rawType} 模拟器` : 'H5 网页游戏'}
                </span>
              </div>
              <button 
                onClick={() => setShowMenu(false)}
                className="w-8 h-8 rounded-full flex items-center justify-center bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15 text-gray-500 dark:text-gray-300 transition-colors active:scale-90"
              >
                <X size={16} />
              </button>
            </div>

            {/* 动作功能按钮列表 */}
            <div className="space-y-2">
              {showControlsBtn && (
                <button
                  onClick={() => {
                    setShowMenu(false);
                    onToggleControls();
                  }}
                  className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-2xl bg-amber-500/10 hover:bg-amber-500/15 text-amber-600 dark:text-amber-400 font-bold text-xs active:scale-95 transition-all"
                >
                  <div className="w-7 h-7 rounded-xl bg-amber-500/15 flex items-center justify-center shrink-0">
                    <Sliders size={14} />
                  </div>
                  <span>按键与手柄设置</span>
                </button>
              )}

              {isEmulator && onOpenRomSelector && (
                <button
                  onClick={() => {
                    setShowMenu(false);
                    onOpenRomSelector();
                  }}
                  className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-2xl bg-indigo-500/10 hover:bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 font-bold text-xs active:scale-95 transition-all"
                >
                  <div className="w-7 h-7 rounded-xl bg-indigo-500/15 flex items-center justify-center shrink-0">
                    <ListFilter size={14} />
                  </div>
                  <span>游戏合集列表</span>
                </button>
              )}

              {netplayInfo && (
                <div className="px-3.5 py-2 rounded-2xl bg-indigo-500/10 border border-indigo-500/20 text-xs">
                  <div className="font-bold text-indigo-400 flex items-center justify-between">
                    <span className="truncate">{netplayInfo.roomName}</span>
                    <span>{netplayInfo.playersCount}/{netplayInfo.maxPlayers} 人</span>
                  </div>
                  {netplayInfo.isHost && onNetplaySync && (
                    <button
                      onClick={() => {
                        setShowMenu(false);
                        onNetplaySync();
                      }}
                      className="mt-2 w-full py-1.5 rounded-xl bg-indigo-500 text-white font-bold text-[11px] active:scale-95 transition-all"
                    >
                      重新同步画面
                    </button>
                  )}
                </div>
              )}

              <button
                onClick={() => {
                  setShowMenu(false);
                  onCloseGame();
                }}
                className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-2xl bg-red-500/10 hover:bg-red-500/15 text-red-500 font-bold text-xs active:scale-95 transition-all"
              >
                <div className="w-7 h-7 rounded-xl bg-red-500/15 flex items-center justify-center shrink-0">
                  <LogOut size={14} />
                </div>
                <span>退出当前游戏</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default MobileFloatingGameMenu;
