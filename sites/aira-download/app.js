"use strict";

const dialog = document.querySelector(".info-dialog");
const title = document.querySelector("#dialog-title");
const description = document.querySelector("#dialog-description");
const eyebrow = document.querySelector("#dialog-eyebrow");
const details = document.querySelector("#dialog-details");

const messages = {
  about: {
    eyebrow: "Знакомьтесь, AIRA",
    title: "От идеи к ясному требованию.",
    description: "Мы создаём настольный редактор, который помогает находить неоднозначности в требованиях. Вы запускаете проверку, разбираете замечания и сами решаете, что изменить.",
    details: ["Модель и редактор DOCX уже включены в установщик.", "Проверка требований выполняется на вашем компьютере."],
  },
  macInstall: {
    eyebrow: "Пилотная версия для Mac",
    title: "Как открыть AIRA.",
    description: "Эта сборка пока не подписана сертификатом разработчика и не прошла проверку Apple. Поэтому macOS может заблокировать первое открытие.",
    details: ["Скачивайте установщик с этого сайта. Модель проверяет требования локально на вашем компьютере."],
    steps: [
      "Откройте скачанный DMG и перенесите AIRA в папку «Программы».",
      "Запустите AIRA из «Программ». Если появится предупреждение Apple, нажмите «Готово».",
      "Откройте  → «Системные настройки» → «Конфиденциальность и безопасность».",
      "Прокрутите до раздела «Безопасность». Рядом с сообщением об AIRA нажмите «Всё равно открыть».",
      "Подтвердите запуск паролем Mac или Touch ID и нажмите «Открыть».",
    ],
    afterSteps: "Если кнопки нет, снова запустите AIRA и вернитесь в настройки. Разрешайте запуск только для сборки, которую вы скачали с нашего сайта и решили использовать.",
    helpUrl: "https://support.apple.com/ru-ru/102445",
  },
  requirements: {
    eyebrow: "Перед установкой",
    title: "Системные требования.",
    description: "Windows 10/11, 64 бита (x64), или macOS 14 и новее на Mac с чипом Apple Silicon (M1 и новее).",
    details: [
      "В установщик включены редактор AIRA и локальная модель. Требования проверяются на вашем компьютере.",
      "Вместе с AIRA устанавливаются Python и библиотеки для запуска редактора и модели, а также PostgreSQL для хранения документов, черновиков и результатов. Устанавливать их отдельно не требуется.",
      "Пакет также содержит компонент обновлений: Sparkle на Mac и WinSparkle на Windows. Для окна Windows-приложения нужен Microsoft Edge WebView2 Runtime.",
      "Папка программы выбирается в Windows-установщике; данные пользователя хранятся отдельно от неё. На первом запуске AIRA подготавливает хранилище и проверяет целостность файлов модели.",
      "У пилотного Windows-установщика пока нет подписи издателя: SmartScreen может показать предупреждение о неизвестном приложении.",
      "На Mac откройте скачанный образ и перенесите AIRA в «Программы». Если AIRA уже установлена, закройте её перед заменой.",
      "Ключ вводится один раз, при активации. При следующих запусках лицензия проверяется автоматически через интернет; повторно вводить действующий ключ не нужно.",
      "AIRA на Mac проверяет обновления и загружает их автоматически. Установка завершается после сохранения правок и закрытия AIRA. Версии 0.2.4 и ниже нужно один раз заменить вручную из-за переезда сервера.",
      "AIRA на Windows проверяет обновления при запуске и предлагает установить новую версию. С версии 0.2.0 нужно один раз обновиться вручную.",
      "После обновления до 0.2.7 нужно один раз повторно ввести ключ активации. Следующие запуски — автоматически, с проверкой лицензии через интернет.",
      "У Mac-сборки пока нет подписи Developer ID и проверки Apple, поэтому macOS может заблокировать первое открытие. Это ограничение текущей сборки; автоматическое обновление его не устраняет.",
      "Сборки для Intel Mac и Windows ARM не опубликованы. Минимальный объём оперативной памяти пока не установлен испытаниями.",
    ],
  },
};

function showInfo(key) {
  const message = messages[key];
  if (!message) return;
  eyebrow.textContent = message.eyebrow;
  title.textContent = message.title;
  description.textContent = message.description;
  details.replaceChildren(...message.details.map((text) => {
    const paragraph = document.createElement("p");
    paragraph.textContent = text;
    return paragraph;
  }));
  if (message.steps) {
    const list = document.createElement("ol");
    list.className = "install-steps";
    list.replaceChildren(...message.steps.map((text) => {
      const item = document.createElement("li");
      item.textContent = text;
      return item;
    }));
    details.append(list);
  }
  if (message.afterSteps) {
    const note = document.createElement("p");
    note.textContent = message.afterSteps;
    details.append(note);
  }
  if (message.helpUrl) {
    const paragraph = document.createElement("p");
    const link = document.createElement("a");
    link.href = message.helpUrl;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = "Официальная инструкция Apple";
    paragraph.append(link);
    details.append(paragraph);
  }
  dialog.showModal();
}

document.querySelectorAll("[data-dialog]").forEach((button) => {
  button.addEventListener("click", () => showInfo(button.dataset.dialog));
});
// Keep the installer link native: show help without cancelling the download.
document.querySelector(".mac-button").addEventListener("click", (event) => {
  if (event.currentTarget.hasAttribute("aria-disabled")) return;
  if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) showInfo("macInstall");
});
document.querySelector(".dialog-close").addEventListener("click", () => dialog.close());
document.querySelector(".dialog-done").addEventListener("click", () => dialog.close());
dialog.addEventListener("click", (event) => {
  const bounds = dialog.getBoundingClientRect();
  if (event.target === dialog && (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom)) dialog.close();
});

// A quiet field of contours: generated locally, no image/font/CDN requests.
const contourLines = document.querySelector("#contour-lines");
for (let ring = 0; ring < 28; ring += 1) {
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  const radius = 96 + ring * 7.1;
  const points = [];
  for (let step = 0; step <= 120; step += 1) {
    const angle = (step / 120) * Math.PI * 2;
    const wave = Math.sin(angle * 3 + ring * .075) * (12 + ring * .28);
    const x = 450 + Math.cos(angle) * (radius + wave) * 1.27;
    const y = 255 + Math.sin(angle) * (radius + wave) * .58;
    points.push(`${step === 0 ? "M" : "L"}${x.toFixed(2)},${y.toFixed(2)}`);
  }
  path.setAttribute("d", `${points.join(" ")} Z`);
  contourLines.append(path);
}

const motionPreference = window.matchMedia("(prefers-reduced-motion: reduce)");
const finePointer = window.matchMedia("(pointer: fine)");
const artwork = document.querySelector(".hero-art");
document.addEventListener("pointermove", (event) => {
  if (motionPreference.matches || !finePointer.matches) return;
  artwork.style.setProperty("--pointer-x", `${(event.clientX / window.innerWidth - .5) * 32}px`);
  artwork.style.setProperty("--pointer-y", `${(event.clientY / window.innerHeight - .5) * 20}px`);
}, { passive: true });
document.documentElement.addEventListener("pointerleave", () => {
  artwork.style.setProperty("--pointer-x", "0px");
  artwork.style.setProperty("--pointer-y", "0px");
});

// Published installers are independent of the HTML deployment.
const releaseOrigin = "https://51.250.81.70";
const downloadTargets = [
  { platform: "windows-x64", linkId: "windows-download", noteId: "release-note", label: "Windows 10/11 (64 бита)" },
  { platform: "macos-arm64", linkId: "mac-download", noteId: "mac-release-note", label: "macOS 14+ · Apple Silicon" },
];

function planReleaseLinks(manifest) {
  if (manifest?.schema !== 1) throw new Error("Unsupported release metadata");
  return downloadTargets.map(({ platform, linkId, noteId, label }) => {
    const release = manifest.platforms?.[platform];
    if (typeof release?.version !== "string" || !/^(?:0|[1-9]\d{0,4})(?:\.(?:0|[1-9]\d{0,4})){2}$/.test(release.version)) {
      throw new Error("Invalid installer version");
    }
    const filename = platform === "windows-x64"
      ? `AIRA-Setup-${release.version}.exe`
      : `AIRA-${release.version}-apple-silicon.dmg`;
    const url = `${releaseOrigin}/downloads/${filename}`;
    if (release.filename !== filename || release.url !== url ||
        !Number.isSafeInteger(release.bytes) || release.bytes <= 0 || release.bytes > 2 * 1024 ** 3 ||
        typeof release.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(release.sha256)) {
      throw new Error("Invalid installer metadata");
    }
    // WIN-SITE-029 approved the manual EXE ahead of the Windows update channel.
    if (platform === "windows-x64" && manifest.manual === true && manifest.version === "0.2.9" &&
        manifest.build === 9 && manifest.platforms["macos-arm64"]?.version === "0.2.9" &&
        release.version === "0.2.8") {
      return {
        linkId, noteId,
        url: `${releaseOrigin}/downloads/AIRA-Setup-0.2.9.exe`,
        text: `${label} · 0.2.9 · 501 МБ`,
      };
    }
    const size = Math.max(1, Math.round(release.bytes / 1_000_000));
    return { linkId, noteId, url, text: `${label} · ${release.version} · ${size} МБ` };
  });
}

async function refreshReleaseLinks() {
  try {
    const response = await fetch("/updates/releases.json", {
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error("Release metadata unavailable");
    const plan = planReleaseLinks(await response.json());
    for (const { linkId, noteId, url, text } of plan) {
      const link = document.getElementById(linkId);
      link.href = url;
      link.removeAttribute("aria-disabled");
      const note = document.getElementById(noteId);
      note.textContent = text;
      note.classList.add("available");
    }
  } catch {
    document.getElementById("release-note").textContent = "Сведения о сборках недоступны. Попробуйте обновить страницу.";
  }
}

refreshReleaseLinks();
