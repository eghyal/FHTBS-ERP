import React, { useState, useEffect, useRef } from "react";
import { Modal } from "@/shared/ui/Modal";
import { Button } from "@/shared/ui/Button";
import {
  User as UserIcon,
  Camera,
  Trash2,
  KeyRound,
  Eye,
  EyeOff,
  CheckCircle2,
  Loader2,
  ShieldAlert,
} from "lucide-react";
import { cn } from "@/utils/format";
import { useAuth } from "@/shared/contexts/AuthContext";
import { useToast } from "@/shared/contexts/ToastContext";
import { apiFetch } from "@/utils/api";

export const UserProfileModal: React.FC = () => {
  const {
    user,
    token,
    isProfileModalOpen,
    profileModalInitialTab,
    closeProfileModal,
    updateUserProfileLocal,
  } = useAuth();
  const { showToast } = useToast();

  const [activeTab, setActiveTab] = useState<"profile" | "pin">("profile");

  // Profile fields
  const [fullName, setFullName] = useState("");
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // PIN fields
  const [verifyMethod, setVerifyMethod] = useState<"pin" | "password">("pin");
  const [currentPin, setCurrentPin] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPin, setNewPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [showPins, setShowPins] = useState(false);
  const [isSavingPin, setIsSavingPin] = useState(false);
  const [pinError, setPinError] = useState("");
  const newPinInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isProfileModalOpen) return;
    setActiveTab(profileModalInitialTab);
    setFullName(user?.name || "");
    setAvatarUrl(user?.avatar_url || null);
    setVerifyMethod("pin");
    setCurrentPin("");
    setCurrentPassword("");
    setNewPin("");
    setConfirmPin("");
    setPinError("");
    setShowPins(false);
  }, [isProfileModalOpen, profileModalInitialTab, user?.name, user?.avatar_url]);

  useEffect(() => {
    if (isProfileModalOpen && activeTab === "pin") {
      const timer = setTimeout(() => {
        newPinInputRef.current?.focus();
      }, 120);
      return () => clearTimeout(timer);
    }
  }, [isProfileModalOpen, activeTab]);

  if (!user) return null;

  const initials = String(user.username || user.name || "US")
    .substring(0, 2)
    .toUpperCase();

  const handlePhotoFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";

    if (!file.type.startsWith("image/")) {
      showToast("Please select an image file (JPG, PNG, or WEBP).", "error");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      showToast("Maximum photo size is 5 MB.", "error");
      return;
    }

    setIsUploadingPhoto(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("prefix", "avatars");

      const uploadRes = await fetch("/api/upload", {
        method: "POST",
        credentials: "same-origin",
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        body: formData,
      });
      const uploadJson = await uploadRes.json().catch(() => ({}));

      if (!uploadRes.ok || !uploadJson?.url) {
        showToast(
          uploadJson?.error || "Failed to upload profile photo.",
          "error",
        );
        return;
      }

      const uploadedUrl = String(uploadJson.url);
      setAvatarUrl(uploadedUrl);

      // Persist avatar immediately to user profile
      const saveRes = await apiFetch<{ success?: boolean; user?: any }>(
        "/api/auth/profile",
        {
          method: "PUT",
          body: JSON.stringify({ avatar_url: uploadedUrl }),
        },
        user.username,
      );

      if (saveRes.ok && saveRes.data?.user) {
        updateUserProfileLocal(saveRes.data.user);
        showToast("Profile photo updated.", "success");
      } else {
        showToast(saveRes.error || "Failed to save profile photo.", "error");
      }
    } catch {
      showToast("An error occurred while uploading the photo.", "error");
    } finally {
      setIsUploadingPhoto(false);
    }
  };

  const handleRemoveAvatar = async () => {
    setIsUploadingPhoto(true);
    try {
      const saveRes = await apiFetch<{ success?: boolean; user?: any }>(
        "/api/auth/profile",
        {
          method: "PUT",
          body: JSON.stringify({ avatar_url: null }),
        },
        user.username,
      );
      if (saveRes.ok && saveRes.data?.user) {
        setAvatarUrl(null);
        updateUserProfileLocal(saveRes.data.user);
        showToast("Profile photo removed.", "success");
      } else {
        showToast(saveRes.error || "Failed to remove profile photo.", "error");
      }
    } catch {
      showToast("Failed to remove profile photo.", "error");
    } finally {
      setIsUploadingPhoto(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = fullName.trim();
    if (trimmed.length < 2) {
      showToast("Full name must be at least 2 characters.", "error");
      return;
    }

    setIsSavingProfile(true);
    try {
      const res = await apiFetch<{ success?: boolean; user?: any }>(
        "/api/auth/profile",
        {
          method: "PUT",
          body: JSON.stringify({ name: trimmed, avatar_url: avatarUrl }),
        },
        user.username,
      );
      if (res.ok && res.data?.user) {
        updateUserProfileLocal(res.data.user);
        showToast("Profile updated successfully.", "success");
        closeProfileModal();
      } else {
        showToast(res.error || "Failed to update profile.", "error");
      }
    } catch {
      showToast("Failed to connect to the server.", "error");
    } finally {
      setIsSavingProfile(false);
    }
  };

  const handleSavePin = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinError("");

    const cleanNew = newPin.replace(/\D/g, "");
    const cleanConfirm = confirmPin.replace(/\D/g, "");

    if (!/^\d{6}$/.test(cleanNew)) {
      setPinError("Daily Auth PIN must be exactly 6 digits.");
      return;
    }
    if (cleanNew !== cleanConfirm) {
      setPinError("PIN confirmation does not match.");
      return;
    }

    if (user.has_daily_pin) {
      if (verifyMethod === "pin" && !/^\d{6}$/.test(currentPin.trim())) {
        setPinError("Enter your current 6-digit PIN.");
        return;
      }
      if (verifyMethod === "password" && !currentPassword.trim()) {
        setPinError("Enter your account password for verification.");
        return;
      }
    }

    setIsSavingPin(true);
    try {
      const res = await apiFetch<{
        success?: boolean;
        has_daily_pin?: boolean;
        message?: string;
      }>(
        "/api/auth/daily-pin",
        {
          method: "PUT",
          body: JSON.stringify({
            new_pin: cleanNew,
            ...(user.has_daily_pin
              ? verifyMethod === "pin"
                ? { current_pin: currentPin.trim() }
                : { current_password: currentPassword.trim() }
              : {}),
          }),
        },
        user.username,
      );

      if (res.ok) {
        updateUserProfileLocal({ has_daily_pin: true });
        showToast(
          res.data?.message || "6-digit Daily Auth PIN saved successfully.",
          "success",
        );
        closeProfileModal();
      } else {
        setPinError(res.error || "Failed to save Daily Auth PIN.");
      }
    } catch {
      setPinError("An error occurred while saving your PIN.");
    } finally {
      setIsSavingPin(false);
    }
  };

  return (
    <Modal
      isOpen={isProfileModalOpen}
      onClose={closeProfileModal}
      maxWidth="md"
      title={
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-full bg-stone-100 border border-stone-200/80 flex items-center justify-center text-stone-700 shrink-0">
            {activeTab === "pin" ? (
              <KeyRound className="w-4 h-4" />
            ) : (
              <UserIcon className="w-4 h-4" />
            )}
          </div>
          <div>
            <h3 className="text-sm font-semibold text-stone-900 leading-tight">
              Profile &amp; Account Security
            </h3>
            <p className="text-[11px] text-stone-400 font-normal mt-0.5">
              {user.username} · {user.role}
            </p>
          </div>
        </div>
      }
      contentClassName="p-0"
    >
      {/* Minimalist Segmented Tabs */}
      <div className="px-5 pt-3 pb-0 border-b border-stone-100 flex items-center gap-6">
        <button
          type="button"
          onClick={() => setActiveTab("profile")}
          className={cn(
            "pb-2.5 text-xs font-semibold border-b-2 transition-colors cursor-pointer",
            activeTab === "profile"
              ? "border-stone-900 text-stone-900"
              : "border-transparent text-stone-400 hover:text-stone-700",
          )}
        >
          Profile &amp; Photo
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("pin")}
          className={cn(
            "pb-2.5 text-xs font-semibold border-b-2 transition-colors flex items-center gap-2 cursor-pointer",
            activeTab === "pin"
              ? "border-stone-900 text-stone-900"
              : "border-transparent text-stone-400 hover:text-stone-700",
          )}
        >
          <span>Daily Auth PIN</span>
          {!user.has_daily_pin && (
            <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
          )}
        </button>
      </div>

      {activeTab === "profile" ? (
        <form onSubmit={handleSaveProfile} className="p-5 space-y-5">
          {/* Avatar Uploader */}
          <div className="flex items-center gap-4">
            <div className="relative w-18 h-18 rounded-full bg-stone-100 border border-stone-200/80 overflow-hidden flex items-center justify-center shrink-0">
              {avatarUrl ? (
                <img
                  src={avatarUrl}
                  alt={user.name || user.username}
                  className="w-full h-full object-cover"
                />
              ) : (
                <span className="text-lg font-semibold text-stone-700">
                  {initials}
                </span>
              )}
              {isUploadingPhoto && (
                <div className="absolute inset-0 bg-white/75 flex items-center justify-center">
                  <Loader2 className="w-5 h-5 text-stone-700 animate-spin" />
                </div>
              )}
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/avif"
                  onChange={handlePhotoFileChange}
                  className="hidden"
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={isUploadingPhoto}
                  onClick={() => fileInputRef.current?.click()}
                  leftIcon={<Camera className="w-3.5 h-3.5" />}
                >
                  {avatarUrl ? "Change Photo" : "Upload Photo"}
                </Button>
                {avatarUrl && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={isUploadingPhoto}
                    onClick={handleRemoveAvatar}
                    className="text-stone-500 hover:text-rose-600"
                    leftIcon={<Trash2 className="w-3.5 h-3.5" />}
                  >
                    Remove
                  </Button>
                )}
              </div>
              <p className="text-[11px] text-stone-400">
                JPG, PNG, or WEBP format (max. 5 MB).
              </p>
            </div>
          </div>

          <div className="space-y-3 border-t border-stone-100 pt-4">
            <div>
              <label className="text-xs font-medium text-stone-600 block mb-1.5">
                Full Name
              </label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={80}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Account display name"
                className="w-full px-3.5 py-2.5 text-xs font-medium bg-white border border-stone-200 rounded-xl text-stone-900 outline-none focus:border-stone-900 transition-colors"
              />
            </div>

            <div className="grid grid-cols-2 gap-3 pt-1">
              <div className="px-3 py-2 rounded-xl bg-stone-50 border border-stone-100">
                <span className="text-[10px] text-stone-400 block">
                  Username
                </span>
                <span className="text-xs font-medium text-stone-700">
                  {user.username}
                </span>
              </div>
              <div className="px-3 py-2 rounded-xl bg-stone-50 border border-stone-100">
                <span className="text-[10px] text-stone-400 block">
                  Authority
                </span>
                <span className="text-xs font-medium text-stone-700">
                  {user.role} · {user.level || "Staff"}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-stone-100">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={closeProfileModal}
            >
              Close
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={isSavingProfile || isUploadingPhoto}
              isLoading={isSavingProfile}
            >
              Save Profile
            </Button>
          </div>
        </form>
      ) : (
        <form onSubmit={handleSavePin} className="p-5 space-y-4">
          {/* PIN Status Strip */}
          <div
            className={cn(
              "px-3.5 py-2.5 rounded-xl border flex items-center gap-2.5 text-xs",
              user.has_daily_pin
                ? "bg-emerald-50/60 border-emerald-200/70 text-emerald-800"
                : "bg-amber-50/70 border-amber-200/80 text-amber-900",
            )}
          >
            {user.has_daily_pin ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" />
            )}
            <span className="font-medium leading-snug">
              {user.has_daily_pin
                ? "Daily Auth PIN is active and encrypted. Use your 6-digit PIN to authorize documents."
                : "Daily Auth PIN is not set yet. Set your 6-digit PIN to enable document approvals and authorization."}
            </span>
          </div>

          {pinError && (
            <div className="px-3.5 py-2.5 rounded-xl bg-rose-50 border border-rose-200/80 text-xs font-medium text-rose-700">
              {pinError}
            </div>
          )}

          {user.has_daily_pin && (
            <div className="space-y-2.5 pb-2 border-b border-stone-100">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-stone-600">
                  Identity Verification
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setVerifyMethod((m) => (m === "pin" ? "password" : "pin"));
                    setPinError("");
                  }}
                  className="text-[11px] font-medium text-stone-500 hover:text-stone-900 underline underline-offset-2 cursor-pointer"
                >
                  {verifyMethod === "pin"
                    ? "Forgot PIN? Use account password"
                    : "Verify with current PIN"}
                </button>
              </div>

              {verifyMethod === "pin" ? (
                <input
                  type={showPins ? "text" : "password"}
                  inputMode="numeric"
                  maxLength={6}
                  autoComplete="off"
                  value={currentPin}
                  onChange={(e) =>
                    setCurrentPin(e.target.value.replace(/\D/g, "").slice(0, 6))
                  }
                  placeholder="Enter current 6-digit PIN"
                  className="w-full px-3.5 py-2.5 text-sm font-mono tracking-[0.35em] bg-white border border-stone-200 rounded-xl text-stone-900 outline-none focus:border-stone-900 placeholder:tracking-normal placeholder:font-sans placeholder:text-xs placeholder:text-stone-400"
                />
              ) : (
                <input
                  type={showPins ? "text" : "password"}
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Enter your login password"
                  className="w-full px-3.5 py-2.5 text-xs font-medium bg-white border border-stone-200 rounded-xl text-stone-900 outline-none focus:border-stone-900 placeholder:text-stone-400"
                />
              )}
            </div>
          )}

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-stone-600">
                {user.has_daily_pin
                  ? "New PIN (6 Digits)"
                  : "Create Daily Auth PIN (6 Digits)"}
              </label>
              <button
                type="button"
                onClick={() => setShowPins((s) => !s)}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-stone-500 hover:text-stone-900 cursor-pointer"
              >
                {showPins ? (
                  <>
                    <EyeOff className="w-3.5 h-3.5" />
                    <span>Hide</span>
                  </>
                ) : (
                  <>
                    <Eye className="w-3.5 h-3.5" />
                    <span>Show</span>
                  </>
                )}
              </button>
            </div>

            <input
              ref={newPinInputRef}
              type={showPins ? "text" : "password"}
              inputMode="numeric"
              maxLength={6}
              required
              autoComplete="new-password"
              value={newPin}
              onChange={(e) =>
                setNewPin(e.target.value.replace(/\D/g, "").slice(0, 6))
              }
              placeholder="e.g. 482910"
              className="w-full px-3.5 py-2.5 text-sm font-mono tracking-[0.4em] bg-white border border-stone-200 rounded-xl text-stone-900 outline-none focus:border-stone-900 placeholder:tracking-normal placeholder:font-sans placeholder:text-xs placeholder:text-stone-400"
            />

            <div>
              <label className="text-xs font-medium text-stone-600 block mb-1.5">
                Confirm New PIN
              </label>
              <input
                type={showPins ? "text" : "password"}
                inputMode="numeric"
                maxLength={6}
                required
                autoComplete="new-password"
                value={confirmPin}
                onChange={(e) =>
                  setConfirmPin(e.target.value.replace(/\D/g, "").slice(0, 6))
                }
                placeholder="Re-enter 6-digit PIN"
                className="w-full px-3.5 py-2.5 text-sm font-mono tracking-[0.4em] bg-white border border-stone-200 rounded-xl text-stone-900 outline-none focus:border-stone-900 placeholder:tracking-normal placeholder:font-sans placeholder:text-xs placeholder:text-stone-400"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-stone-100">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={closeProfileModal}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={isSavingPin || newPin.length !== 6 || confirmPin.length !== 6}
              isLoading={isSavingPin}
            >
              {user.has_daily_pin ? "Update PIN" : "Save & Activate PIN"}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
};
