import React, { useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Check } from 'lucide-react';
import './CustomSelect.css';

export default function CustomSelect({ value, onChange, options, placeholder, label, disabled }) {
  const id = useId();
  const trigger = useRef(null);
  const menu = useRef(null);
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(0);
  const selected = options.findIndex(o => String(o.value) === String(value));
  const name = label || placeholder || '选择选项';
  const expanded = open && !disabled && options.length > 0;

  useLayoutEffect(() => {
    if (!expanded) return;
    const position = () => {
      const box = trigger.current.getBoundingClientRect();
      const above = box.top - 14;
      const below = window.innerHeight - box.bottom - 14;
      const up = below < 220 && above > below;
      const width = Math.min(Math.max(150, box.width), window.innerWidth - 16);
      Object.assign(menu.current.style, {
        width: width + 'px',
        left: Math.max(8, Math.min(box.left, window.innerWidth - width - 8)) + 'px',
        maxHeight: Math.min(286, Math.max(48, up ? above : below)) + 'px',
        top: up ? 'auto' : box.bottom + 6 + 'px',
        bottom: up ? window.innerHeight - box.top + 6 + 'px' : 'auto'
      });
    };
    const outside = event => {
      if (!menu.current.contains(event.target) && !trigger.current.contains(event.target)) setOpen(false);
    };
    position();
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('scroll', position, true);
    window.addEventListener('resize', position);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('scroll', position, true);
      window.removeEventListener('resize', position);
    };
  }, [expanded]);

  useLayoutEffect(() => {
    if (expanded) menu.current.children[cursor]?.scrollIntoView({ block: 'nearest' });
  }, [expanded, cursor]);

  function toggle() {
    setCursor(Math.max(0, selected));
    setOpen(!expanded);
  }
  function choose(index) {
    if (!options[index]) return;
    setOpen(false);
    trigger.current.focus({ preventScroll: true });
    onChange(options[index].value);
  }
  function handleKey(e) {
    if (e.key === 'Tab') { setOpen(false); return; }
    if (!['ArrowDown','ArrowUp','Home','End','Enter',' ','Escape'].includes(e.key)) return;
    if (e.key === 'Escape' && !expanded) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape') return setOpen(false);
    if (!expanded) return toggle();
    if (e.key === 'Enter' || e.key === ' ') return choose(cursor);
    if (e.key === 'Home') return setCursor(0);
    if (e.key === 'End') return setCursor(options.length - 1);
    setCursor(i => (i + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length);
  }

  return <>
    <button ref={trigger} type="button" role="combobox" aria-label={name}
      aria-controls={expanded ? id : undefined} aria-expanded={expanded}
      aria-activedescendant={expanded ? id + '-' + cursor : undefined}
      className="lg-choice" disabled={disabled || !options.length}
      onClick={toggle} onKeyDown={handleKey}>
      <span>{options[selected]?.label ?? placeholder ?? '暂无选项'}</span>
      <ChevronDown size={16} />
    </button>
    {expanded && createPortal(
      <div ref={menu} id={id} role="listbox" aria-label={name} className="lg-options"
        onMouseDown={e=>e.preventDefault()} onClick={e=>e.stopPropagation()}>
        {options.map((opt,i) => (
          <div key={opt.value} id={id + '-' + i} role="option"
            aria-selected={selected === i} data-active={cursor === i}
            onClick={()=>choose(i)}>
            <span>{opt.label}</span>{selected === i && <Check size={16}/>}
          </div>
        ))}
      </div>, document.body)}
  </>;
}
