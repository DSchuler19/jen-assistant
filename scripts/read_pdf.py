import json
import os
import sys

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")


def main() -> None:
    if len(sys.argv) < 2:
        print(json.dumps({"ok": False, "error": "Caminho do arquivo não informado."}, ensure_ascii=False))
        sys.exit(1)

    path = sys.argv[1]
    if not os.path.exists(path):
        print(json.dumps({"ok": False, "error": "Arquivo não encontrado."}, ensure_ascii=False))
        sys.exit(1)

    ext = os.path.splitext(path)[1].lower()
    try:
        if ext == ".pdf":
            from pypdf import PdfReader

            reader = PdfReader(path)
            pages_text: list[str] = []
            for idx, page in enumerate(reader.pages):
                if idx >= 40:
                    break
                extracted = (page.extract_text() or "").strip()
                if extracted:
                    pages_text.append(extracted)
            full_text = "\n\n".join(pages_text)
            page_count = len(reader.pages)
        else:
            with open(path, "r", encoding="utf-8", errors="replace") as fh:
                full_text = fh.read()
            page_count = 1

        # Keep response clean and bounded
        cleaned_lines = [ln.strip() for ln in full_text.splitlines() if ln.strip()]
        highlights = cleaned_lines[:8]
        preview = "\n".join(cleaned_lines)[:3500]

        print(
            json.dumps(
                {
                    "ok": True,
                    "pageCount": page_count,
                    "charCount": len(full_text),
                    "highlights": highlights,
                    "preview": preview,
                },
                ensure_ascii=False,
            )
        )
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False))
        sys.exit(1)


if __name__ == "__main__":
    main()
