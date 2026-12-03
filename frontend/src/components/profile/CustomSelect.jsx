import React, { useState } from 'react';
import { ChevronDown } from 'lucide-react';

const CustomSelect = ({ value, onChange, options, placeholder, isDark, disabled }) => {
  const [isOpen, setIsOpen] = useState(false);
  const selectedOption = options.find(o => String(o.value) === String(value));

  return (
    <div className="relative w-full">
      <div
        onClick={() => { if (!disabled) setIsOpen(!isOpen); }}
        tabIndex={disabled ? -1 : 0}
        onBlur={() => setTimeout(() => setIsOpen(false), 200)}
        className={`w-full flex justify-between items-center rounded-2xl px-4 py-3 text-sm font-bold transition-all border border-transparent outline-none select-none ${
          disabled 
            ? 'opacity-50 cursor-not-allowed' 
            : 'cursor-pointer'
        } ${isDark
          ? (disabled ? 'bg-white/5' : 'bg-white/5 hover:bg-white/10 focus:border-white/20')
          : (disabled ? 'bg-gray-100' : 'bg-gray-100 hover:bg-gray-200 focus:border-black/10')
        }`}
      >
        <span className={selectedOption ? (isDark ? 'text-white' : 'text-gray-900') : 'text-gray-400'}>
          {selectedOption ? selectedOption.label : placeholder}
        </span>
        <ChevronDown size={16} className={`text-gray-400 transition-transform duration-300 ${isOpen ? 'rotate-180' : ''}`} />
      </div>

      <div
        className={`absolute top-full left-0 right-0 mt-2 p-2 rounded-2xl shadow-xl z-[250] border origin-top transition-all duration-200 ${isOpen ? 'opacity-100 scale-y-100 pointer-events-auto' : 'opacity-0 scale-y-95 pointer-events-none'
          } ${isDark ? 'bg-[#2C2C2E] border-white/5' : 'bg-white border-black/5'} max-h-56 overflow-y-auto no-scrollbar`}
      >
        {options.length === 0 ? (
          <div className="px-4 py-3 text-sm font-bold text-gray-400 text-center">暂无选项</div>
        ) : (
          options.map((opt) => {
            const isSelected = String(value) === String(opt.value);
            return (
              <div
                key={opt.value}
                onClick={(e) => {
                  e.stopPropagation();
                  onChange(opt.value);
                  setIsOpen(false);
                }}
                className={`px-4 py-3 rounded-xl text-sm font-bold cursor-pointer transition-all select-none mb-1 last:mb-0 ${isSelected
                  ? 'bg-blue-600 text-white shadow-md'
                  : (isDark ? 'hover:bg-white/5 text-gray-300' : 'hover:bg-gray-100 text-gray-700')
                  }`}
              >
                {opt.label}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};

export default CustomSelect;
