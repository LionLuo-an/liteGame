import React from 'react';

const SubPageWrapper = ({ isDark, children }) => {
  return (
    <div className={`animate-in slide-in-from-right-full duration-300 fill-mode-forwards fixed top-0 left-0 w-full h-screen z-[100] flex flex-col ${isDark ? 'bg-black text-white' : 'bg-[#F5F6F8] text-[#1A1A1A]'}`}>
      <div className="flex-1 overflow-y-auto no-scrollbar relative">
        {children}
      </div>
    </div>
  );
};

export default SubPageWrapper;
