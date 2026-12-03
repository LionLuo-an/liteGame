
export const calculateLayout = (items, containerWidth, targetRowHeight = 220, margin = 2) => {
    if (!items || items.length === 0 || !containerWidth) return [];

    const rows = [];
    let currentRow = [];
    let currentAspectRatioSum = 0;

    for (const item of items) {
        // Support both Photo objects (width/height) and Album/Library objects (cover_width/cover_height)
        const w = Number(item.width || item.cover_width || 300);
        const h = Number(item.height || item.cover_height || 200);
        
        // Safety check for zero dimensions
        const safeW = w > 0 ? w : 300;
        const safeH = h > 0 ? h : 200;
        
        const aspectRatio = safeW / safeH;

        currentRow.push({ ...item, aspectRatio });
        currentAspectRatioSum += aspectRatio;

        const totalMargin = (currentRow.length - 1) * margin;
        const currentWidth = currentAspectRatioSum * targetRowHeight + totalMargin;

        if (currentWidth >= containerWidth) {
            const availableWidth = containerWidth - totalMargin;
            const actualHeight = availableWidth / currentAspectRatioSum;
            rows.push(currentRow.map(i => ({
                ...i,
                displayHeight: actualHeight,
                displayWidth: i.aspectRatio * actualHeight
            })));
            currentRow = [];
            currentAspectRatioSum = 0;
        }
    }
    if (currentRow.length > 0) {
        rows.push(currentRow.map(i => ({
            ...i,
            displayHeight: targetRowHeight,
            displayWidth: i.aspectRatio * targetRowHeight
        })));
    }
    return rows;
};
