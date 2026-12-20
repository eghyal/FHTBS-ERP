import { apiFetch } from "@/utils/api";
import React, { useState, useRef, useEffect } from "react";
import { useAuth } from "@/shared/contexts/AuthContext";
import { ArrowRight, Lock, Unlock, User, Globe } from "lucide-react";
import { Input } from "@/shared/ui/Input";
import { useNavigate } from "react-router-dom";

import { hasGodMode } from "@/utils/permissions";
import { useTheme } from "@/shared/contexts/ThemeContext";
import { gsap } from "@/utils/gsapSetup";

export default function HrLogin() {
  const { appLogo } = useTheme();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const { login } = useAuth();
  const navigate = useNavigate();
  const pageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const ctx = gsap.context(() => {
      const mm = gsap.matchMedia();
      mm.add("(prefers-reduced-motion: no-preference)", () => {
        const tl = gsap.timeline({ defaults: { ease: "power3.out" } });
        tl.from("[data-auth-brand]", {
          autoAlpha: 0,
          y: 20,
          duration: 0.55,
          stagger: 0.07,
          clearProps: "transform,opacity,visibility",
        }).from(
          "[data-auth-card]",
          {
            autoAlpha: 0,
            y: 22,
            scale: 0.985,
            duration: 0.55,
            clearProps: "transform,opacity,visibility",
          },
          "-=0.35",
        );
      });
    }, pageRef);

    return () => ctx.revert();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setIsLoading(true);

    try {
      const res = await apiFetch("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ username: username.trim(), password }),
      });

      if (res.ok && res.data?.user) {
        if (res.data.user.role === "HR" || hasGodMode(res.data.user)) {
          login(res.data.user, res.data.token, res.data.dailyAuthKey);
          navigate("/hr");
        } else {
          setError(
            "Access denied. This portal is strictly for Human Resources personnel.",
          );
        }
      } else {
        setError(res.error || "Login failed");
      }
    } catch (err) {
      setError("A network error occurred. Please try again.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div ref={pageRef} className="min-h-screen bg-[#FDFDFD] dark:bg-[#0c0e13] text-stone-900 dark:text-stone-100 flex items-center justify-center p-4 font-sans relative overflow-hidden transition-colors duration-200">
      {/* Visit Public Website top-right button */}
      <div data-auth-brand className="absolute top-6 right-6 md:top-8 md:right-8 z-20">
        <a
          href="/"
          className="inline-flex items-center gap-2 px-5 py-2.5 bg-white/90 dark:bg-stone-800/80 hover:bg-stone-50 dark:hover:bg-stone-700/80 border border-stone-200/80 dark:border-stone-700/80 backdrop-blur-md rounded-full text-[11px] font-bold uppercase tracking-widest text-stone-700 dark:text-stone-300 transition-all shadow-sm active:scale-95 group"
        >
          <Globe className="w-4 h-4 text-stone-400 group-hover:text-stone-600 dark:text-stone-400 dark:group-hover:text-stone-300 transition-colors" />
          <span>Visit Public Website</span>
          <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-1 transition-transform text-stone-400 group-hover:text-stone-600 dark:text-stone-400 dark:group-hover:text-stone-300" />
        </a>
      </div>

      <div className="absolute top-0 left-0 w-full h-96 bg-gradient-to-b from-stone-100 dark:from-stone-900/30 to-transparent -z-10" />
      <div
        className="absolute -top-24 -right-24 w-96 h-96 rounded-full opacity-60 -z-10 pointer-events-none"
        style={{ background: "radial-gradient(circle, rgba(214,211,209,0.4) 0%, transparent 70%)" }}
      />
      <div
        className="absolute -bottom-24 -left-24 w-96 h-96 rounded-full opacity-60 -z-10 pointer-events-none"
        style={{ background: "radial-gradient(circle, rgba(214,211,209,0.4) 0%, transparent 70%)" }}
      />

      <div className="max-w-md w-full">
        <div data-auth-brand className="text-center mb-10">
          <a
            href="/"
            className="inline-flex items-center justify-center w-20 h-20 mb-6 drop-shadow-md hover:scale-105 transition-transform cursor-pointer"
          >
            <img
              src={appLogo}
              alt="Paving Joss Logo"
              onError={(e) => {
                e.currentTarget.src = "/logo.png";
              }}
              className="w-20 h-20 object-contain drop-shadow-sm"
              referrerPolicy="no-referrer"
              crossOrigin="anonymous"
            />
          </a>
          <h1 className="text-2xl md:text-[26px] font-bold text-stone-900 dark:text-stone-100 tracking-tight font-sans">
            Portal Operasional SDM
          </h1>
          <p className="text-stone-500 dark:text-stone-400 mt-1.5 text-xs font-medium tracking-wide">
            Human Resources Information System · CV. Batu Emas Group
          </p>
        </div>

        <div data-auth-card className="bg-white/95 dark:bg-[#141821]/95 backdrop-blur-xl border border-stone-200/90 dark:border-white/10 rounded-3xl p-8 md:p-9 shadow-[0_24px_60px_-15px_rgba(28,25,23,0.12)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.65)]">
          <form onSubmit={handleSubmit} className="space-y-6">
            {error && (
              <div className="p-3 bg-red-50 border border-red-100 text-[#b02524] text-xs font-semibold rounded-xl text-center animate-in fade-in zoom-in duration-200">
                {error}
              </div>
            )}

            <div className="space-y-2">
              <label className="text-xs font-semibold text-stone-500 uppercase tracking-wider">
                Employee ID
              </label>
              <Input
                icon={<User className="w-4 h-4" />}
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Enter HR username"
                required
              />
            </div>

            <div className="space-y-2">
              <label className="text-xs font-semibold text-stone-500 uppercase tracking-wider">
                Secure Passcode
              </label>
              <div className="relative">
                <Input
                  icon={<Lock className="w-4 h-4" />}
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter password"
                  required
                  className="pr-11"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-4 top-1/2 -translate-y-1/2 p-1 rounded hover:bg-stone-100 text-stone-400 hover:text-stone-700 transition-colors cursor-pointer flex items-center justify-center outline-none"
                  tabIndex={-1}
                >
                  {showPassword ? (
                    <Unlock className="w-4 h-4" />
                  ) : (
                    <Lock className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={isLoading}
              className="login-submit-btn w-full py-3.5 bg-stone-900 text-white font-bold text-[10px] uppercase tracking-[0.2em] rounded-xl hover:bg-stone-800 transition-all flex items-center justify-center gap-2 group shadow-xl shadow-stone-900/15 active:scale-[0.98] disabled:opacity-50 mt-4 cursor-pointer"
            >
              {isLoading ? "Authenticating..." : "Sign In"}{" "}
              <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
