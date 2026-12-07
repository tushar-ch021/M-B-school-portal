import React, { useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useBranding } from '../utils/brandingConfig';
import authService from '../services/authService';
import {
  Lock,
  Mail,
  AlertCircle,
  ShieldCheck,
  KeyRound,
  ArrowLeft,
  Eye,
  EyeOff,
  CheckCircle2,
  Phone
} from 'lucide-react';
import toast from 'react-hot-toast';

const Login = () => {
  const [mode, setMode] = useState('login'); // 'login' | 'forgot' | 'reset'

  // Login form state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Forgot / Reset password state
  const [resetEmail, setResetEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);

  const [error, setError] = useState('');
  const [infoMessage, setInfoMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const { login, isAuthenticated } = useAuth();
  const { branding } = useBranding();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  // If already authenticated, bypass login
  useEffect(() => {
    if (isAuthenticated) {
      navigate('/');
    }
  }, [isAuthenticated, navigate]);

  // Check if session has expired from route query parameters
  useEffect(() => {
    if (searchParams.get('expired') === 'true') {
      setError('Your admin session has expired. Please login again.');
    }
  }, [searchParams]);

  const switchMode = (nextMode) => {
    setError('');
    setInfoMessage('');
    if (nextMode === 'forgot') {
      setResetEmail(email.trim());
    }
    setMode(nextMode);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!email || !password) {
      setError('Please fill in all credential fields.');
      return;
    }

    setError('');
    setInfoMessage('');
    setSubmitting(true);
    const toastId = toast.loading('Verifying admin credentials...');
    try {
      await login(email, password);
      toast.success('Login successful! Welcome back.', { id: toastId });
      navigate('/');
    } catch (err) {
      const errMsg = err.response?.data?.message || 'Invalid email or password';
      setError(errMsg);
      toast.error('Authentication failed', { id: toastId });
    } finally {
      setSubmitting(false);
    }
  };

  const handleRequestOtp = async (e) => {
    e.preventDefault();
    const targetEmail = resetEmail.trim();
    if (!targetEmail) {
      setError('Please enter your admin Gmail address.');
      return;
    }

    setError('');
    setInfoMessage('');
    setSubmitting(true);
    const toastId = toast.loading('Sending 6-digit OTP to Gmail...');
    try {
      const data = await authService.forgotPassword(targetEmail);
      const msg = data?.message || 'If an administrator account matches that email, a 6-digit OTP has been sent to your Gmail.';
      toast.success('OTP request processed! Check your Gmail inbox/spam.', { id: toastId });
      setInfoMessage(msg);
      setOtp('');
      setNewPassword('');
      setConfirmNewPassword('');
      setMode('reset');
    } catch (err) {
      const errMsg = err.response?.data?.message || 'Unable to send OTP email';
      setError(errMsg);
      toast.error('OTP request failed', { id: toastId });
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetPassword = async (e) => {
    e.preventDefault();
    setError('');
    setInfoMessage('');

    const cleanOtp = otp.trim();
    if (!/^\d{6}$/.test(cleanOtp)) {
      setError('Please enter the 6-digit OTP sent to your Gmail.');
      return;
    }

    if (newPassword.trim().length < 8) {
      setError('New password must be at least 8 characters long.');
      return;
    }

    if (newPassword.trim() !== confirmNewPassword.trim()) {
      setError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    const toastId = toast.loading('Verifying OTP and updating password...');
    try {
      const data = await authService.resetPassword({
        email: resetEmail.trim(),
        otp: cleanOtp,
        newPassword
      });
      toast.success(data?.message || 'Password reset successful!', { id: toastId });
      setEmail(resetEmail.trim());
      setPassword('');
      setOtp('');
      setNewPassword('');
      setConfirmNewPassword('');
      setMode('login');
      setInfoMessage('Password updated successfully. Sign in with your new password.');
    } catch (err) {
      const errMsg = err.response?.data?.message || 'Invalid or expired OTP';
      setError(errMsg);
      toast.error(errMsg, { id: toastId });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="relative flex min-h-screen items-center justify-center bg-gray-50 px-4 py-12 sm:px-6 lg:px-8 overflow-hidden">
      {/* Ambient Radial Lighting */}
      <div className="pointer-events-none fixed inset-0 bg-radial from-transparent via-gray-50/50 to-gray-100/80 z-0" />

      <div className="relative z-10 w-full max-w-md space-y-6">
        {/* Header Branding section */}
        <div className="flex flex-col items-center text-center">
          <div className="h-28 w-28 bg-white rounded-full flex items-center justify-center p-1 border-4 border-navy-900 shadow-premium overflow-hidden">
            <img
              src="/logo.png"
              alt="Logo"
              className="h-full w-full rounded-full object-cover"
              onError={(e) => {
                e.target.style.display = 'none';
              }}
            />
          </div>
          <h2 className="mt-4 text-2xl font-black text-navy-900 tracking-wider">
            {branding.schoolName.toUpperCase()}
          </h2>
          <p className="text-xs text-gray-500 font-semibold uppercase tracking-widest mt-1">
            School Administration Portal
          </p>
        </div>

        {/* Form card */}
        <div className="rounded-card border border-gray-200 bg-white p-8 shadow-premium">
          {error && (
            <div className="mb-4 flex items-start gap-2.5 rounded-lg bg-red-50 p-3.5 text-xs font-semibold text-red-800 border border-red-100">
              <AlertCircle className="h-4.5 w-4.5 shrink-0 text-red-650" />
              <span>{error}</span>
            </div>
          )}

          {infoMessage && (
            <div className="mb-4 flex items-start gap-2.5 rounded-lg bg-green-50 p-3.5 text-xs font-semibold text-green-800 border border-green-200">
              <CheckCircle2 className="h-4.5 w-4.5 shrink-0 text-green-700" />
              <span>{infoMessage}</span>
            </div>
          )}

          {mode === 'login' && (
            <form onSubmit={handleSubmit} className="space-y-5">
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-bold text-gray-400 uppercase tracking-wider">
                    Admin Gmail / Email Address
                  </label>
                  <div className="relative mt-1">
                    <span className="absolute inset-y-0 left-0 flex items-center pl-3 text-gray-400">
                      <Mail className="h-4.5 w-4.5" />
                    </span>
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      required
                      className="block w-full rounded-lg border border-gray-300 bg-white py-2.5 pl-10 pr-4 text-sm text-gray-900 shadow-xs outline-hidden focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                      placeholder="yourname@gmail.com"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between">
                    <label className="block text-xs font-bold text-gray-400 uppercase tracking-wider">
                      Password
                    </label>
                    <button
                      type="button"
                      onClick={() => switchMode('forgot')}
                      className="text-xs font-bold text-navy-900 hover:underline"
                    >
                      Forgot Password?
                    </button>
                  </div>
                  <div className="relative mt-1">
                    <span className="absolute inset-y-0 left-0 flex items-center pl-3 text-gray-400">
                      <Lock className="h-4.5 w-4.5" />
                    </span>
                    <input
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                      className="block w-full rounded-lg border border-gray-300 bg-white py-2.5 pl-10 pr-10 text-sm text-gray-900 shadow-xs outline-hidden focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                      placeholder="••••••••"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute inset-y-0 right-0 flex items-center pr-3 text-gray-400 hover:text-gray-600"
                    >
                      {showPassword ? <EyeOff className="h-4.5 w-4.5" /> : <Eye className="h-4.5 w-4.5" />}
                    </button>
                  </div>
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-navy-900 py-3 text-sm font-bold text-white shadow-premium transition-colors hover:bg-navy-800 disabled:opacity-50"
              >
                <ShieldCheck className="h-4.5 w-4.5" />
                {submitting ? 'Authenticating...' : 'Sign In'}
              </button>
            </form>
          )}

          {mode === 'forgot' && (
            <form onSubmit={handleRequestOtp} className="space-y-5">
              <div>
                <h3 className="text-base font-bold text-navy-900">Reset Admin Password</h3>
                <p className="text-xs text-gray-500 mt-1">
                  Enter your registered admin Gmail address. We will send a 6-digit OTP to verify your identity.
                </p>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-400 uppercase tracking-wider">
                  Admin Gmail Address
                </label>
                <div className="relative mt-1">
                  <span className="absolute inset-y-0 left-0 flex items-center pl-3 text-gray-400">
                    <Mail className="h-4.5 w-4.5" />
                  </span>
                  <input
                    type="email"
                    value={resetEmail}
                    onChange={(e) => setResetEmail(e.target.value)}
                    required
                    className="block w-full rounded-lg border border-gray-300 bg-white py-2.5 pl-10 pr-4 text-sm text-gray-900 shadow-xs outline-hidden focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                    placeholder="yourname@gmail.com"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-navy-900 py-3 text-sm font-bold text-white shadow-premium transition-colors hover:bg-navy-800 disabled:opacity-50"
              >
                <KeyRound className="h-4.5 w-4.5" />
                {submitting ? 'Sending OTP...' : 'Send OTP to Gmail'}
              </button>

              <button
                type="button"
                onClick={() => switchMode('login')}
                className="flex w-full items-center justify-center gap-1.5 text-xs font-bold text-gray-500 hover:text-navy-900"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to Sign In
              </button>
            </form>
          )}

          {mode === 'reset' && (
            <form onSubmit={handleResetPassword} className="space-y-4">
              <div>
                <h3 className="text-base font-bold text-navy-900">Enter Gmail OTP &amp; New Password</h3>
                <p className="text-xs text-gray-500 mt-1">
                  Enter the 6-digit OTP sent to <span className="font-semibold text-navy-900">{resetEmail}</span>.
                </p>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-400 uppercase tracking-wider">
                  6-Digit OTP
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
                  required
                  className="mt-1 block w-full rounded-lg border border-gray-300 bg-white py-2.5 px-4 text-center text-lg font-extrabold tracking-[0.4em] text-navy-900 shadow-xs outline-hidden focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                  placeholder="000000"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-400 uppercase tracking-wider">
                  New Password
                </label>
                <div className="relative mt-1">
                  <span className="absolute inset-y-0 left-0 flex items-center pl-3 text-gray-400">
                    <Lock className="h-4.5 w-4.5" />
                  </span>
                  <input
                    type={showNewPassword ? 'text' : 'password'}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    required
                    minLength={8}
                    className="block w-full rounded-lg border border-gray-300 bg-white py-2.5 pl-10 pr-10 text-sm text-gray-900 shadow-xs outline-hidden focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                    placeholder="Minimum 8 characters"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword(!showNewPassword)}
                    className="absolute inset-y-0 right-0 flex items-center pr-3 text-gray-400 hover:text-gray-600"
                  >
                    {showNewPassword ? <EyeOff className="h-4.5 w-4.5" /> : <Eye className="h-4.5 w-4.5" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-400 uppercase tracking-wider">
                  Confirm New Password
                </label>
                <div className="relative mt-1">
                  <span className="absolute inset-y-0 left-0 flex items-center pl-3 text-gray-400">
                    <Lock className="h-4.5 w-4.5" />
                  </span>
                  <input
                    type={showNewPassword ? 'text' : 'password'}
                    value={confirmNewPassword}
                    onChange={(e) => setConfirmNewPassword(e.target.value)}
                    required
                    minLength={8}
                    className="block w-full rounded-lg border border-gray-300 bg-white py-2.5 pl-10 pr-4 text-sm text-gray-900 shadow-xs outline-hidden focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                    placeholder="Re-enter new password"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-schoolGreen-800 py-3 text-sm font-bold text-white shadow-premium transition-colors hover:bg-schoolGreen-900 disabled:opacity-50"
              >
                <CheckCircle2 className="h-4.5 w-4.5" />
                {submitting ? 'Resetting Password...' : 'Reset Password'}
              </button>

              <div className="flex items-center justify-between pt-1">
                <button
                  type="button"
                  onClick={() => switchMode('forgot')}
                  className="text-xs font-bold text-navy-900 hover:underline"
                >
                  Resend OTP
                </button>
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="flex items-center gap-1 text-xs font-bold text-gray-500 hover:text-navy-900"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Back to Sign In
                </button>
              </div>
            </form>
          )}
        </div>

        <div className="text-center text-[10px] text-gray-400 font-medium space-y-1.5">
          <p>Authorized personnel access only. Actions are monitored and logged.</p>
          <p className="flex items-center justify-center gap-1.5 text-xs font-semibold text-navy-900/80">
            <span>Made by Tushar and Tarun</span>
            <a
              href="tel:8433277975"
              className="inline-flex items-center gap-1 text-schoolGreen-800 hover:underline font-bold"
            >
              <Phone className="h-3.5 w-3.5" />
              <span>8433277975</span>
            </a>
          </p>
        </div>
      </div>
    </div>
  );
};

export default Login;
