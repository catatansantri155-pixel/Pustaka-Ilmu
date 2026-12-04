"use client";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { IconDownload, IconShare, IconX } from "@/components/icons";
import { API_BASE } from "@/lib/api";

/* Fitur "Unduh Aplikasi" (PWA install) — perintah user 28 Nov 2026:
   setiap kali aplikasi dibuka lewat peramban, tombol unduh tampil dan
   TERUS tampil pada setiap kunjungan SAMPAI aplikasi terpasang di HP;
   setelah terpasang tombol tidak pernah muncul lagi.

   Aturan mainnya:
   - Mode standalone/terpasang (matchMedia display-mode, navigator.standalone
     iOS, event 'appinstalled', atau penanda localStorage) → tombol sembunyi
     total dan tidak pernah dirender.
   - Tombol × hanya menutup untuk SESI itu (sessionStorage); kunjungan
     berikutnya tombol wajib muncul lagi selama belum terpasang. Penolakan
     TIDAK PERNAH disimpan permanen.
   - Android/Chrome: event 'beforeinstallprompt' ditangkap dan disimpan;
     ketuk tombol memanggil prompt() bawaannya.
   - iOS Safari tidak punya beforeinstallprompt → ketuk tombol membuka
     lembar petunjuk "Bagikan → Tambah ke Layar Utama".
   Komponen ini juga mendaftarkan service worker minimal (/sw.js,
   passthrough tanpa cache) yang menjadi syarat kriteria pemasangan.

   Pencatat jumlah pemasangan (perintah user 4 Des 2026): perangkat
   melapor SATU kali ke POST /api/app-install — saat event 'appinstalled'
   (Android/Chrome) atau saat pertama kali dibuka dalam mode standalone
   (satu-satunya jalur iOS). Identitasnya hanya UUID acak di localStorage
   perangkat itu sendiri; server menolak hitungan ganda per UUID, dan
   kegagalan laporan tidak pernah mengganggu aplikasi. */

const LS_INSTALLED = "maktabah:app-installed";
const SS_DISMISSED = "maktabah:install-dismissed";
const LS_DEVICE_ID = "maktabah:device-id";
const LS_COUNTED = "maktabah:install-counted";

// Event beforeinstallprompt belum ada di lib DOM standar TypeScript.
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    nav.standalone === true
  );
}

function isIos(): boolean {
  if (typeof window === "undefined") return false;
  return /iphone|ipad|ipod/i.test(window.navigator.userAgent);
}

function devicePlatform(): string {
  const ua = window.navigator.userAgent;
  if (/iphone|ipad|ipod/i.test(ua)) return "ios";
  if (/android/i.test(ua)) return "android";
  return "desktop";
}

function newDeviceId(): string {
  if (typeof window.crypto?.randomUUID === "function") {
    return window.crypto.randomUUID();
  }
  // Cadangan untuk peramban lama tanpa crypto.randomUUID.
  const bytes = new Uint8Array(16);
  window.crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function reportInstall(source: "appinstalled" | "standalone"): void {
  try {
    if (window.localStorage.getItem(LS_COUNTED) === "1") return;
    let deviceId = window.localStorage.getItem(LS_DEVICE_ID);
    if (!deviceId) {
      deviceId = newDeviceId();
      window.localStorage.setItem(LS_DEVICE_ID, deviceId);
    }
    void fetch(`${API_BASE}/api/app-install`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        device_id: deviceId,
        platform: devicePlatform(),
        source,
      }),
      keepalive: true,
    })
      .then((res) => {
        if (res.ok) {
          try {
            window.localStorage.setItem(LS_COUNTED, "1");
          } catch {
            /* abaikan */
          }
        }
      })
      .catch(() => {
        /* gagal lapor: dicoba lagi pada pembukaan berikutnya */
      });
  } catch {
    /* pencatatan tidak boleh mengganggu aplikasi */
  }
}

export default function InstallApp() {
  const pathname = usePathname() || "/";
  const [visible, setVisible] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);
  const [ios, setIos] = useState(false);

  useEffect(() => {
    // Daftarkan service worker (syarat instal PWA). Passthrough total —
    // kegagalan registrasi tidak boleh mengganggu aplikasi.
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }

    if (isStandalone()) {
      // Sudah terpasang dan sedang dibuka sebagai aplikasi: laporkan
      // pemasangan perangkat ini (satu kali) lalu selesai.
      reportInstall("standalone");
      return;
    }
    try {
      if (window.localStorage.getItem(LS_INSTALLED) === "1") return;
      if (window.sessionStorage.getItem(SS_DISMISSED) === "1") return;
    } catch {
      /* penyimpanan tidak tersedia — tombol tetap ditampilkan */
    }
    setIos(isIos());
    setVisible(true);

    const onBeforeInstall = (event: Event) => {
      // Cegah mini-infobar bawaan Chrome; prompt resmi dipanggil dari
      // tombol kita sendiri saat diketuk.
      event.preventDefault();
      setDeferred(event as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      reportInstall("appinstalled");
      try {
        window.localStorage.setItem(LS_INSTALLED, "1");
      } catch {
        /* abaikan */
      }
      setVisible(false);
      setSheetOpen(false);
      setDeferred(null);
    };
    const media = window.matchMedia("(display-mode: standalone)");
    const onDisplayMode = (event: MediaQueryListEvent) => {
      if (event.matches) onInstalled();
    };

    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);
    media.addEventListener?.("change", onDisplayMode);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
      media.removeEventListener?.("change", onDisplayMode);
    };
  }, []);

  // Area admin tidak perlu tombol instal publik.
  if (pathname.startsWith("/admin")) return null;
  if (!visible) return null;

  const dismissForSession = () => {
    try {
      window.sessionStorage.setItem(SS_DISMISSED, "1");
    } catch {
      /* abaikan */
    }
    setVisible(false);
    setSheetOpen(false);
  };

  const handleInstallClick = async () => {
    if (!deferred) {
      // iOS Safari & peramban tanpa prompt bawaan → lembar petunjuk manual.
      setSheetOpen(true);
      return;
    }
    try {
      await deferred.prompt();
      const choice = await deferred.userChoice;
      if (choice.outcome === "accepted") {
        reportInstall("appinstalled");
        try {
          window.localStorage.setItem(LS_INSTALLED, "1");
        } catch {
          /* abaikan */
        }
        setVisible(false);
        setDeferred(null);
      } else {
        // Ditolak lewat dialog bawaan: tutup untuk sesi ini saja, sesuai
        // aturan — kunjungan berikutnya tombol muncul lagi.
        dismissForSession();
      }
    } catch {
      setSheetOpen(true);
    }
  };

  return (
    <>
      {/* Pil mengambang RAMPING di TENGAH BAWAH, tepat di ATAS navigasi
          bawah (perintah user 4 Des 2026): satu kapsul ramping berisi
          tombol unduh + pemisah tipis + tombol ×, menggantikan pil besar
          dan lingkaran × terpisah. Animasi berulang yang elegan: kilau
          cahaya menyapu kapsul dan cincin emas berdenyut lembut keluar
          (kelas .install-pill-anim & .install-shine-anim di globals.css;
          mati otomatis pada prefers-reduced-motion). Posisi tetap: pojok
          kanan bawah dipakai tombol Tentang mengambang di beranda, kiri
          bawah menabrak pil navigasi bawah. Di layar besar (nav bawah
          sembunyi) pil turun ke bottom-8. z-40: di bawah nav (z-50) dan
          jauh di bawah splash/onboarding (z-110/120). */}
      <div className="fixed bottom-[calc(6.25rem+env(safe-area-inset-bottom))] left-1/2 z-40 -translate-x-1/2 lg:bottom-8">
        <div className="install-pill-anim relative flex items-center overflow-hidden rounded-full bg-emerald-deep/95 shadow-pill backdrop-blur-md">
          <span
            aria-hidden="true"
            className="install-shine-anim pointer-events-none absolute inset-y-0 left-0 w-1/3 bg-gradient-to-r from-transparent via-white/25 to-transparent"
          />
          <button
            type="button"
            onClick={handleInstallClick}
            className="relative inline-flex min-h-9 items-center gap-1.5 py-1.5 pl-3.5 pr-3 text-xs font-bold tracking-wide text-white transition hover:bg-white/10"
          >
            <IconDownload className="h-4 w-4 text-gold" />
            Unduh Aplikasi
          </button>
          <span aria-hidden="true" className="relative h-4 w-px bg-white/25" />
          <button
            type="button"
            onClick={dismissForSession}
            aria-label="Tutup tombol unduh untuk sesi ini"
            className="relative flex h-9 w-8 shrink-0 items-center justify-center text-white/85 transition hover:bg-white/10 hover:text-white"
          >
            <IconX className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Lembar petunjuk pemasangan manual (iOS Safari / tanpa prompt). */}
      {sheetOpen ? (
        <div
          className="fixed inset-0 z-[90] flex items-end justify-center bg-emerald-deep/60 backdrop-blur-sm sm:items-center sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-labelledby="judul-pasang-aplikasi"
          onClick={() => setSheetOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-t-3xl bg-paper p-6 shadow-lift sm:rounded-3xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <h2 id="judul-pasang-aplikasi" className="text-base font-extrabold text-emerald-deep">
                Pasang Maktabah Al-&rsquo;Ilmiyyah
              </h2>
              <button
                type="button"
                onClick={() => setSheetOpen(false)}
                aria-label="Tutup petunjuk pemasangan"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-emerald-deep transition hover:bg-surface"
              >
                <IconX className="h-4 w-4" />
              </button>
            </div>
            {ios ? (
              <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm leading-relaxed text-ink">
                <li>
                  Ketuk tombol <strong>Bagikan</strong>{" "}
                  <IconShare className="inline h-4 w-4 align-[-2px] text-emerald" />{" "}
                  di bilah Safari.
                </li>
                <li>
                  Pilih <strong>Tambah ke Layar Utama</strong>.
                </li>
                <li>
                  Ketuk <strong>Tambah</strong> — ikon Maktabah akan muncul di
                  layar utama HP.
                </li>
              </ol>
            ) : (
              <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm leading-relaxed text-ink">
                <li>
                  Buka menu peramban (ikon titik tiga atau garis tiga).
                </li>
                <li>
                  Pilih <strong>Instal aplikasi</strong> atau{" "}
                  <strong>Tambah ke layar utama</strong>.
                </li>
                <li>
                  Ikuti langkahnya sampai selesai — ikon Maktabah akan muncul
                  di layar utama HP.
                </li>
              </ol>
            )}
            <button
              type="button"
              onClick={() => setSheetOpen(false)}
              className="mt-5 inline-flex min-h-11 w-full items-center justify-center rounded-full bg-emerald px-5 text-sm font-bold text-white shadow-soft transition hover:bg-emerald-deep"
            >
              Mengerti
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}
