import { useState } from 'react';
import api from '../utils/api';
import { useNavigate } from 'react-router-dom';
import { toast } from '../utils/toast';

export const RegisterPageLogic = (role = 'user') => {
    const [username, setUsername] = useState('');
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [error, setError] = useState('');

    const navigate = useNavigate();

    const handleRegister = async (e) => {
        e.preventDefault();
        setError('');

        const trimmedUsername = username.trim();
        const trimmedEmail = email.trim().toLowerCase();

        if (trimmedUsername.length < 6) {
            setError('Tên đăng nhập phải có ít nhất 6 ký tự.');
            toast.warning('Tên đăng nhập phải có ít nhất 6 ký tự.');
            return;
        }
        if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
            setError('Vui lòng nhập địa chỉ email hợp lệ.');
            toast.warning('Vui lòng nhập địa chỉ email hợp lệ.');
            return;
        }
        if (password.length < 6) {
            setError('Mật khẩu phải có ít nhất 6 ký tự.');
            toast.warning('Mật khẩu phải có ít nhất 6 ký tự.');
            return;
        }
        if (password !== confirmPassword) {
            setError('Mật khẩu xác nhận không khớp.');
            toast.warning('Mật khẩu xác nhận không khớp.');
            return;
        }

        try {
            await axios.post('http://localhost:5000/api/auth/register', {
                username: trimmedUsername,
                email: trimmedEmail,
                password,
                role
            });
            toast.success('Đăng ký tài khoản thành công! Vui lòng đăng nhập để tiếp tục.');
            setUsername('');
            setEmail('');
            setPassword('');
            setConfirmPassword('');
            setTimeout(() => {
                navigate('/login');
            }, 500);
        } catch (err) {
            let errorMsg = 'Không thể kết nối đến máy chủ. Vui lòng kiểm tra lại kết nối mạng.';
            if (err.response && err.response.data) {
                const serverError = err.response.data;
                if (serverError.code === 11000) {
                    errorMsg = 'Tên đăng nhập này đã được sử dụng. Vui lòng chọn tên khác.';
                } else if (typeof serverError === 'string') {
                    errorMsg = serverError;
                } else if (serverError.message) {
                    errorMsg = serverError.message;
                } else {
                    errorMsg = 'Lỗi hệ thống: Không thể tạo tài khoản vào lúc này.';
                }
            }
            setError(errorMsg);
            toast.error(errorMsg);
        }
    };

    return {
        username,
        setUsername,
        email,
        setEmail,
        password,
        setPassword,
        confirmPassword,
        setConfirmPassword,
        error,
        handleRegister
    };
};
