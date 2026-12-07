import React, { useState, useEffect } from 'react';
import { Mail, Lock, User, ShieldCheck, KeyRound, Eye, EyeOff, CheckCircle2, AlertCircle } from 'lucide-react';
import toast from 'react-hot-toast';
import authService from '../services/authService';
import { useAuth } from '../context/AuthContext';

const AccountSettings = () => {
  const { admin, updateAdminProfile } = useAuth();

  // Account details form state
  const [name, setName] = useState(admin?.name || '');
  const [email, setEmail] = useState(admin?.email || '');
  const [accountPassword, setAccountPassword] = useState('');
  const [showAccountPassword, setShowAccountPassword] = useState(false);
  const [savingAccount, setSavingAccount] = useState(false);
  const [accountError, setAccountError] = useState('');

  // Change password form state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrentPw, setShowCurrentPw] = useState(false);
  const [showNewPw, setShowNewPw] = useState(false);
  const [showConfirmPw, setShowConfirmPw] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState('');

  useEffect(() => {
    if (admin) {
      setName(admin.name || '');
      setEmail(admin.email || '');
    }
  }, [admin]);

  const emailChanged = email.trim().toLowerCase() !== (admin?.email || '').toLowerCase();

  const handleAccountSubmit = async (e) => {
    e.preventDefault();
    setAccountError('');

    const trimmedName = name.trim();
    const trimmedEmail = email.trim().toLowerCase();

    if (!trimmedName || !trimmedEmail) {
      setAccountError('Name and Gmail address are required.');
      return;
    }

    if (emailChanged && !accountPassword.trim()) {
      setAccountError('Please enter your current password to confirm the email change.');
      return;
    }

    setSavingAccount(true);
    const toastId = toast.loading('Updating admin account...');
    try {
      const data = await authService.updateAccount({
        name: trimmedName,
        email: trimmedEmail,
        currentPassword: accountPassword
      });
      if (data?.admin) {
        updateAdminProfile(data.admin);
      }
      setAccountPassword('');
      toast.success('Account details updated!', { id: toastId });
    } catch (err) {
      const msg = err.response?.data?.message || 'Failed to update account details';
      setAccountError(msg);
      toast.error(msg, { id: toastId });
    } finally {
      setSavingAccount(false);
    }
  };

  const handlePasswordSubmit = async (e) => {
    e.preventDefault();
    setPasswordError('');

    if (!currentPassword || !newPassword || !confirmPassword) {
      setPasswordError('Please fill in all password fields.');
      return;
    }

    if (newPassword.trim().length < 8) {
      setPasswordError('New password must be at least 8 characters long.');
      return;
    }

    if (newPassword.trim() !== confirmPassword.trim()) {
      setPasswordError('New password and confirmation do not match.');
      return;
    }

    setSavingPassword(true);
    const toastId = toast.loading('Updating password...');
    try {
      await authService.changePassword({
        currentPassword,
        newPassword
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      toast.success('Password changed successfully!', { id: toastId });
    } catch (err) {
      const msg = err.response?.data?.message || 'Failed to change password';
      setPasswordError(msg);
      toast.error(msg, { id: toastId });
    } finally {
      setSavingPassword(false);
    }
  };

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      {/* Header Banner */}
      <div className="rounded-card bg-navy-900 text-white p-6 shadow-premium flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-schoolGreen-300" />
            <h2 className="text-lg font-extrabold md:text-xl">Admin Account &amp; Security</h2>
          </div>
          <p className="text-xs text-gray-300 max-w-2xl">
            Manage your login Gmail address and password directly here. Changes are saved permanently in the database and persist across deployments.
          </p>
        </div>
        <div className="rounded-lg bg-white/10 px-3.5 py-2 text-xs border border-white/15 shrink-0">
          <p className="text-[10px] uppercase tracking-wider text-gray-300 font-semibold">Active Login Email</p>
          <p className="font-bold text-white">{admin?.email}</p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Account Details Card */}
        <div className="rounded-card border border-gray-200 bg-white p-6 shadow-flat space-y-5">
          <div className="border-b border-gray-150 pb-3">
            <h3 className="text-sm font-bold text-navy-900 uppercase tracking-wider flex items-center gap-2">
              <Mail className="h-4 w-4 text-schoolGreen-800" />
              Login Gmail &amp; Profile
            </h3>
            <p className="text-xs text-gray-500 mt-1">
              Set the Gmail address used for signing in and receiving password-reset OTP codes.
            </p>
          </div>

          <form onSubmit={handleAccountSubmit} className="space-y-4">
            {accountError && (
              <div className="flex items-start gap-2 rounded-lg bg-red-50 p-3 text-xs font-semibold text-red-800 border border-red-100">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{accountError}</span>
              </div>
            )}

            <div>
              <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">
                Administrator Name
              </label>
              <div className="relative">
                <span className="absolute inset-y-0 left-0 flex items-center pl-3 text-gray-400">
                  <User className="h-4 w-4" />
                </span>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  className="block w-full rounded-lg border border-gray-300 bg-white py-2.5 pl-10 pr-4 text-sm text-gray-900 outline-hidden focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                  placeholder="School Administrator"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">
                Admin Login Email (Gmail)
              </label>
              <div className="relative">
                <span className="absolute inset-y-0 left-0 flex items-center pl-3 text-gray-400">
                  <Mail className="h-4 w-4" />
                </span>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  className="block w-full rounded-lg border border-gray-300 bg-white py-2.5 pl-10 pr-4 text-sm text-gray-900 outline-hidden focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                  placeholder="yourname@gmail.com"
                />
              </div>
            </div>

            {emailChanged && (
              <div>
                <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">
                  Current Password (Required to Change Email)
                </label>
                <div className="relative">
                  <span className="absolute inset-y-0 left-0 flex items-center pl-3 text-gray-400">
                    <Lock className="h-4 w-4" />
                  </span>
                  <input
                    type={showAccountPassword ? 'text' : 'password'}
                    value={accountPassword}
                    onChange={(e) => setAccountPassword(e.target.value)}
                    required
                    className="block w-full rounded-lg border border-gray-300 bg-white py-2.5 pl-10 pr-10 text-sm text-gray-900 outline-hidden focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                    placeholder="Enter current password"
                  />
                  <button
                    type="button"
                    onClick={() => setShowAccountPassword(!showAccountPassword)}
                    className="absolute inset-y-0 right-0 flex items-center pr-3 text-gray-400 hover:text-gray-600"
                  >
                    {showAccountPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={savingAccount}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-navy-900 py-2.5 text-sm font-bold text-white transition-colors hover:bg-navy-800 disabled:opacity-50"
            >
              <CheckCircle2 className="h-4 w-4" />
              {savingAccount ? 'Saving...' : 'Save Account Details'}
            </button>
          </form>
        </div>

        {/* Change Password Card */}
        <div className="rounded-card border border-gray-200 bg-white p-6 shadow-flat space-y-5">
          <div className="border-b border-gray-150 pb-3">
            <h3 className="text-sm font-bold text-navy-900 uppercase tracking-wider flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-schoolGreen-800" />
              Change Password
            </h3>
            <p className="text-xs text-gray-500 mt-1">
              Update your admin password anytime without touching Render environment variables.
            </p>
          </div>

          <form onSubmit={handlePasswordSubmit} className="space-y-4">
            {passwordError && (
              <div className="flex items-start gap-2 rounded-lg bg-red-50 p-3 text-xs font-semibold text-red-800 border border-red-100">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{passwordError}</span>
              </div>
            )}

            <div>
              <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">
                Current Password
              </label>
              <div className="relative">
                <span className="absolute inset-y-0 left-0 flex items-center pl-3 text-gray-400">
                  <Lock className="h-4 w-4" />
                </span>
                <input
                  type={showCurrentPw ? 'text' : 'password'}
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  required
                  className="block w-full rounded-lg border border-gray-300 bg-white py-2.5 pl-10 pr-10 text-sm text-gray-900 outline-hidden focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                  placeholder="Enter current password"
                />
                <button
                  type="button"
                  onClick={() => setShowCurrentPw(!showCurrentPw)}
                  className="absolute inset-y-0 right-0 flex items-center pr-3 text-gray-400 hover:text-gray-600"
                >
                  {showCurrentPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">
                New Password
              </label>
              <div className="relative">
                <span className="absolute inset-y-0 left-0 flex items-center pl-3 text-gray-400">
                  <KeyRound className="h-4 w-4" />
                </span>
                <input
                  type={showNewPw ? 'text' : 'password'}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  required
                  minLength={8}
                  className="block w-full rounded-lg border border-gray-300 bg-white py-2.5 pl-10 pr-10 text-sm text-gray-900 outline-hidden focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                  placeholder="Minimum 8 characters"
                />
                <button
                  type="button"
                  onClick={() => setShowNewPw(!showNewPw)}
                  className="absolute inset-y-0 right-0 flex items-center pr-3 text-gray-400 hover:text-gray-600"
                >
                  {showNewPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">
                Confirm New Password
              </label>
              <div className="relative">
                <span className="absolute inset-y-0 left-0 flex items-center pl-3 text-gray-400">
                  <KeyRound className="h-4 w-4" />
                </span>
                <input
                  type={showConfirmPw ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                  minLength={8}
                  className="block w-full rounded-lg border border-gray-300 bg-white py-2.5 pl-10 pr-10 text-sm text-gray-900 outline-hidden focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                  placeholder="Re-enter new password"
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPw(!showConfirmPw)}
                  className="absolute inset-y-0 right-0 flex items-center pr-3 text-gray-400 hover:text-gray-600"
                >
                  {showConfirmPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={savingPassword}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-schoolGreen-800 py-2.5 text-sm font-bold text-white transition-colors hover:bg-schoolGreen-900 disabled:opacity-50"
            >
              <Lock className="h-4 w-4" />
              {savingPassword ? 'Updating Password...' : 'Update Password'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};

export default AccountSettings;
