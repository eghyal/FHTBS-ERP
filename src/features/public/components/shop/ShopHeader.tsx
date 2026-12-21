import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ShoppingBag, Search, Package, ArrowLeft, X, LogOut } from "lucide-react";
import { cn } from "@/utils/format";

interface ShopHeaderProps {
  searchQuery: string;
  onSearchChange: (q: string) => void;
  cartItemCount: number;
  orderCount?: number;
  onOpenCart: () => void;
  onOpenTracking: () => void;
  customer?: any | null;
  onOpenAuth?: () => void;
  onOpenProfile?: () => void;
  onLogoutCustomer?: () => void;
}

export function ShopHeader({
  searchQuery,
  onSearchChange,
  cartItemCount,
  orderCount = 0,
  onOpenCart,
  onOpenTracking,
  customer,
  onOpenAuth,
  onOpenProfile,
  onLogoutCustomer,
}: ShopHeaderProps) {
  const [isSearchFocused, setIsSearchFocused] = useState(false);
  const navigate = useNavigate();

  const handleBack = () => {
    if (window.history.length > 1) {
      navigate(-1);
    } else {
      navigate("/");
    }
  };

  return (
    <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-stone-200 transition-colors">
      {/* Main Navbar Row */}
      <div className="max-w-[1400px] mx-auto px-3 sm:px-6 lg:px-8 h-16 sm:h-[72px] flex items-center justify-between gap-2.5 sm:gap-4">
        {/* Brand & Prominent Back Button (Always visible on mobile & desktop) */}
        <div className="flex items-center gap-2.5 sm:gap-4 shrink-0">
          <button
            type="button"
            onClick={handleBack}
            className="public-focus-ring flex items-center gap-1.5 min-h-[42px] px-3 rounded-lg bg-stone-50 hover:bg-stone-100 active:scale-[0.98] text-stone-800 font-semibold text-xs border border-stone-200 transition-all touch-manipulation cursor-pointer shrink-0 whitespace-nowrap"
            title="Kembali"
            aria-label="Kembali"
          >
            <ArrowLeft className="w-4 h-4 text-stone-700" />
            <span className="text-xs font-semibold">Kembali</span>
          </button>

          <Link to="/shop" className="public-focus-ring flex items-center gap-2.5 group shrink-0 rounded-lg py-1">
            <img
              src="/logo.png"
              alt="Logo Paving Joss"
              className="h-8 sm:h-9 w-auto object-contain transition-transform group-hover:scale-105"
            />
            <span className="font-sans text-base sm:text-lg font-extrabold tracking-[-0.025em] text-stone-900 whitespace-nowrap">
              Toko Pabrik
            </span>
          </Link>
        </div>

        {/* Global Product Search (Desktop and Tablet Row) */}
        <div className="hidden md:flex flex-1 max-w-xl mx-4 lg:mx-6">
          <div
            className={cn(
              "w-full relative flex items-center bg-stone-50 rounded-lg border transition-all duration-200 min-h-[42px]",
              isSearchFocused
                ? "bg-white border-stone-900 ring-2 ring-stone-900/5"
                : "border-stone-200 hover:border-stone-300"
            )}
          >
            <Search className="w-4 h-4 text-stone-400 ml-3.5 shrink-0" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              onFocus={() => setIsSearchFocused(true)}
              onBlur={() => setIsSearchFocused(false)}
              placeholder="Search paving blocks, curbstones, drainage channels..."
              className="w-full bg-transparent py-2.5 px-3 text-sm text-stone-900 placeholder:text-stone-400 focus:outline-hidden"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => onSearchChange("")}
                className="p-1.5 mr-1.5 text-stone-400 hover:text-stone-700 rounded-md hover:bg-stone-200/60 cursor-pointer"
                aria-label="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Actions in exact order: 1. Sign In / Customer Profile -> 2. Pesanan -> 3. Keranjang */}
        <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
          {/* 1. Customer Authentication Chip / Sign In Button */}
          {customer ? (
            <div className="flex items-center gap-1 p-1 bg-stone-50 border border-stone-200 rounded-lg shrink-0 min-h-[42px]">
              <button
                type="button"
                onClick={onOpenProfile}
                data-testid="shop-customer-profile-btn"
                title={
                  customer.phone
                    ? "Lihat & Lengkapi Profil Pelanggan"
                    : "Lengkapi Nomor WhatsApp & Perusahaan di Profil"
                }
                aria-label="Profil Pelanggan"
                className="public-focus-ring flex items-center gap-1.5 px-1 py-0.5 rounded-md hover:bg-white transition-colors cursor-pointer min-h-[34px]"
              >
                <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-md overflow-hidden bg-stone-200 shrink-0 border border-white">
                  <img
                    src={
                      customer.avatar_url ||
                      `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(
                        customer.customer_name || "C",
                      )}`
                    }
                    alt={customer.customer_name}
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="hidden lg:block text-left px-1 min-w-0 max-w-[130px]">
                  <div className="text-[11px] font-bold text-stone-900 truncate">
                    {customer.customer_name}
                  </div>
                  <div className="text-[10px] text-stone-500 truncate">
                    {customer.company || (!customer.phone ? "Lengkapi WA" : "Profil Pelanggan")}
                  </div>
                </div>
              </button>
              {onLogoutCustomer && (
                <button
                  type="button"
                  onClick={onLogoutCustomer}
                  title="Sign Out"
                  aria-label="Sign Out"
                  className="public-focus-ring p-1.5 text-stone-500 hover:text-[#b02524] hover:bg-white rounded-md transition-colors cursor-pointer shrink-0 min-w-[32px] min-h-[32px] flex items-center justify-center"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          ) : (
            onOpenAuth && (
              <button
                type="button"
                onClick={onOpenAuth}
                className="public-focus-ring flex items-center justify-center px-3.5 sm:px-4 min-h-[42px] rounded-lg text-xs sm:text-sm font-bold text-stone-800 hover:text-stone-900 bg-white hover:bg-stone-50 border border-stone-200 transition-all active:scale-[0.98] touch-manipulation cursor-pointer whitespace-nowrap shrink-0"
                title="Sign In"
                aria-label="Sign In"
              >
                <span className="font-bold">Sign In</span>
              </button>
            )
          )}

          {/* 2. Orders Button */}
          <button
            type="button"
            onClick={onOpenTracking}
            className="public-focus-ring relative flex items-center gap-1.5 px-3 sm:px-3.5 min-h-[42px] rounded-lg text-xs sm:text-sm font-semibold text-stone-700 hover:text-stone-900 bg-white hover:bg-stone-50 border border-stone-200 transition-all active:scale-[0.98] touch-manipulation cursor-pointer whitespace-nowrap shrink-0"
            title={customer ? "Lihat Pesanan Saya" : "Masuk untuk Melihat Pesanan"}
            aria-label="Pesanan Saya"
          >
            <Package className="w-4 h-4 text-stone-700 shrink-0" />
            <span>Pesanan</span>
            {customer && orderCount > 0 && (
              <span className="bg-stone-100 text-[#b02524] border border-stone-200 text-[10px] sm:text-[11px] font-bold font-mono tabular-nums px-1.5 py-0.5 rounded-md min-w-[20px] text-center leading-none">
                {orderCount > 99 ? "99+" : orderCount}
              </span>
            )}
          </button>

          {/* 3. Cart Button */}
          <button
            type="button"
            onClick={onOpenCart}
            className="public-focus-ring relative flex items-center gap-1.5 sm:gap-2 px-3.5 sm:px-4 min-h-[42px] rounded-lg bg-[#b02524] hover:bg-[#8e1d1c] text-white font-semibold text-xs sm:text-sm transition-all active:scale-[0.98] touch-manipulation cursor-pointer whitespace-nowrap shrink-0"
            aria-label="Lihat Keranjang"
            title="Keranjang Belanja"
          >
            <ShoppingBag className="w-4 h-4 shrink-0" />
            <span className="hidden sm:inline">Keranjang</span>
            {cartItemCount > 0 && (
              <span className="bg-white/20 text-white text-[10px] sm:text-[11px] font-bold font-mono tabular-nums px-1.5 py-0.5 rounded-md min-w-[20px] text-center leading-none">
                {cartItemCount > 99 ? "99+" : cartItemCount}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Dedicated Mobile Search Row (Clean, unclipped, easy thumb input on < md screens) */}
      <div className="md:hidden px-3 pb-2.5 pt-0 bg-white">
        <div
          className={cn(
            "relative flex items-center bg-stone-50 rounded-lg border transition-all duration-200 min-h-[42px]",
            isSearchFocused
              ? "bg-white border-stone-900 ring-2 ring-stone-900/5"
              : "border-stone-200 hover:border-stone-300"
          )}
        >
          <Search className="w-4 h-4 text-stone-400 ml-3 shrink-0" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            onFocus={() => setIsSearchFocused(true)}
            onBlur={() => setIsSearchFocused(false)}
            placeholder="Search paving blocks, curbstones..."
            className="w-full bg-transparent py-2 px-2.5 text-xs text-stone-900 placeholder:text-stone-400 focus:outline-hidden"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchChange("")}
              className="p-1.5 mr-1.5 text-stone-400 hover:text-stone-700 rounded-md hover:bg-stone-200/60 cursor-pointer"
              aria-label="Clear search"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
