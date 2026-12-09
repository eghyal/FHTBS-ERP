import React, { useState, useEffect } from "react";
import { Plus, Check, Eye, Package } from "lucide-react";
import { ShopProduct } from "@/types/shop";
import { formatIDR } from "@/utils/format";

interface ProductCardProps {
  product: ShopProduct;
  onAddToCart: (product: ShopProduct, qty: number) => void;
  onViewDetail: (product: ShopProduct) => void;
  onContactSales?: (product: ShopProduct) => void;
  isAuthenticated?: boolean;
}

export function ProductCard({
  product,
  onAddToCart,
  onViewDetail,
  onContactSales,
}: ProductCardProps) {
  const [isAdded, setIsAdded] = useState(false);
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [product.id, product.image_url]);

  const hasDiscount = product.promo_price > 0 && product.promo_price < product.unit_price;
  const displayPrice = hasDiscount ? product.promo_price : product.unit_price;
  const isB2B =
    product.availability_type === "MAKE_TO_ORDER" ||
    (product.availability_type === "AUTO" && displayPrice <= 0);

  const discountPct = hasDiscount
    ? Math.round(((product.unit_price - product.promo_price) / product.unit_price) * 100)
    : 0;

  const handleQuickAdd = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isB2B) {
      if (onContactSales) {
        onContactSales(product);
      } else {
        onViewDetail(product);
      }
      return;
    }
    onAddToCart(product, product.moq || 1);
    setIsAdded(true);
    setTimeout(() => setIsAdded(false), 1400);
  };

  const hasValidCover = Boolean(product.image_url && product.image_url.trim() !== "") && !imgError;

  return (
    <div
      onClick={() => onViewDetail(product)}
      className="cv-auto group h-full bg-white rounded-xl border border-stone-200 hover:border-stone-400 hover:shadow-[0_14px_30px_-14px_rgba(28,25,23,0.12)] transition-all duration-200 flex flex-col overflow-hidden cursor-pointer relative"
    >
      {/* Top Image Container (Unobstructed photography with max 1 crisp promo/status tag) */}
      <div className="relative aspect-4/3 w-full bg-stone-100 overflow-hidden">
        {hasValidCover ? (
          <img
            src={product.image_url}
            alt={product.name}
            className="w-full h-full object-cover object-center group-hover:scale-[1.03] transition-transform duration-500"
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setImgError(true)}
          />
        ) : (
          <div className="w-full h-full bg-gradient-to-br from-stone-100 via-stone-200/70 to-stone-100 flex flex-col items-center justify-center p-4 text-center">
            <div className="w-11 h-11 rounded-lg bg-white border border-stone-200 flex items-center justify-center text-stone-400 mb-2">
              <Package className="w-5 h-5" />
            </div>
            <span className="text-[10px] font-mono font-bold text-stone-500 uppercase tracking-wider">
              {product.item_code}
            </span>
          </div>
        )}

        {/* Single Crisp Top-Left Tag */}
        {(hasDiscount || product.badge) && (
          <div className="absolute top-3 left-3 z-10">
            {hasDiscount ? (
              <span className="inline-block px-2 py-1 rounded-md bg-[#b02524] text-white text-[10px] font-mono font-bold uppercase tracking-wider">
                -{discountPct}%
              </span>
            ) : (
              <span className="inline-block px-2 py-1 rounded-md bg-[#1c1917] text-white text-[10px] font-mono font-bold uppercase tracking-wider">
                {product.badge}
              </span>
            )}
          </div>
        )}

        {/* Hover Quick View Indicator */}
        <div className="absolute inset-0 bg-[#1c1917]/15 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
          <span className="px-3.5 py-2 rounded-lg bg-white text-stone-900 text-xs font-semibold shadow-sm border border-stone-200 flex items-center gap-1.5 translate-y-1.5 group-hover:translate-y-0 transition-transform">
            <Eye className="w-3.5 h-3.5 text-stone-700" />
            <span>View Specifications</span>
          </span>
        </div>
      </div>

      {/* Card Body */}
      <div className="p-4 sm:p-5 flex-1 flex flex-col justify-between gap-3">
        <div>
          <div className="text-[11px] font-mono font-semibold text-stone-400 uppercase tracking-[0.12em] mb-1.5 truncate">
            {product.category}
            <span className="mx-1.5 text-stone-300">·</span>
            {product.item_code}
          </div>
          <h3 className="text-[15px] font-bold text-stone-900 group-hover:text-[#b02524] transition-colors line-clamp-2 min-h-[2.6rem] leading-snug">
            {product.name}
          </h3>

          {product.dimension && (
            <p className="text-xs text-stone-500 mt-1.5 line-clamp-1">
              Dimensi: <span className="font-medium text-stone-700">{product.dimension}</span>
            </p>
          )}
        </div>

        {/* Price & Action Section */}
        <div className="pt-3 border-t border-stone-100 mt-auto">
          <div className="flex items-baseline justify-between gap-2 mb-3">
            <div className="min-w-0">
              {isB2B ? (
                <div className="flex items-baseline gap-1.5">
                  <span className="text-xs font-bold text-amber-800 uppercase tracking-wider">
                    Custom Order
                  </span>
                  <span className="text-[11px] font-medium text-stone-500">
                    /{product.uom}
                  </span>
                </div>
              ) : (
                <div className="flex items-baseline gap-1">
                  <span className="text-base sm:text-lg font-extrabold text-stone-900 font-mono tabular-nums tracking-tight">
                    {formatIDR(displayPrice)}
                  </span>
                  <span className="text-[11px] font-medium text-stone-500">
                    /{product.uom}
                  </span>
                </div>
              )}
              {hasDiscount && !isB2B && (
                <div className="text-[11px] text-stone-400 line-through font-mono tabular-nums mt-0.5">
                  {formatIDR(product.unit_price)}
                </div>
              )}
            </div>

            {/* Unboxed Stock / Mode indicator */}
            <div className="text-right shrink-0">
              {isB2B ? (
                <span className="text-[11px] font-semibold text-amber-800">
                  Made to Order
                </span>
              ) : product.available_qty > 0 ? (
                <span className="text-[11px] font-semibold text-emerald-700">
                  In Stock
                </span>
              ) : (
                <span className="text-[11px] font-semibold text-amber-700">
                  In Production
                </span>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={handleQuickAdd}
            className={`public-focus-ring w-full min-h-[44px] px-3 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer touch-manipulation ${
              isAdded
                ? "bg-emerald-600 text-white"
                : isB2B
                ? "bg-amber-800 hover:bg-amber-900 text-white active:scale-[0.98]"
                : "bg-[#b02524] hover:bg-[#8e1d1c] text-white active:scale-[0.98]"
            }`}
          >
            {isAdded ? (
              <>
                <Check className="w-3.5 h-3.5" />
                <span>Added to Cart</span>
              </>
            ) : isB2B ? (
              <>
                <Plus className="w-3.5 h-3.5" />
                <span>Request Quote</span>
              </>
            ) : (
              <>
                <Plus className="w-3.5 h-3.5" />
                <span>Add to Cart</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
