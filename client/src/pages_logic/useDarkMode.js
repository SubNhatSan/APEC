import { useState, useEffect, useCallback } from 'react';

// Store đồng bộ toàn cục cho Dark Mode — tránh tuyệt đối lỗi double-invoke của React.StrictMode
const subscribers = new Set();

const getSystemOrSavedDark = () => {
    if (typeof document !== 'undefined') {
        const attr = document.documentElement.getAttribute('data-theme');
        if (attr === 'dark') return true;
        if (attr === 'light') return false;
    }
    try {
        return localStorage.getItem('theme') === 'dark';
    } catch {
        return false;
    }
};

let currentIsDark = getSystemOrSavedDark();

const applyThemeToDOM = (dark) => {
    const themeValue = dark ? 'dark' : 'light';
    if (typeof document !== 'undefined') {
        document.documentElement.setAttribute('data-theme', themeValue);
    }
    try {
        localStorage.setItem('theme', themeValue);
    } catch {
        // Ignored
    }
};

export const useDarkMode = () => {
    const [isDark, setIsDark] = useState(() => {
        currentIsDark = getSystemOrSavedDark();
        return currentIsDark;
    });

    useEffect(() => {
        // Đảm bảo DOM luôn khớp với state hiện tại khi mount
        applyThemeToDOM(currentIsDark);
        if (isDark !== currentIsDark) {
            setIsDark(currentIsDark);
        }

        const listener = (nextDark) => {
            setIsDark(nextDark);
        };
        subscribers.add(listener);

        const handleStorage = (e) => {
            if (e.key === 'theme') {
                const nextDark = e.newValue === 'dark';
                currentIsDark = nextDark;
                applyThemeToDOM(nextDark);
                subscribers.forEach((fn) => fn(nextDark));
            }
        };
        window.addEventListener('storage', handleStorage);

        return () => {
            subscribers.delete(listener);
            window.removeEventListener('storage', handleStorage);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const toggleTheme = useCallback(() => {
        const nextDark = !currentIsDark;
        currentIsDark = nextDark;
        applyThemeToDOM(nextDark);
        subscribers.forEach((fn) => fn(nextDark));
    }, []);

    return { isDark, toggleTheme };
};
