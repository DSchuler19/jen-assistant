import asyncio
import sys

import edge_tts


async def synthesize(text: str, out_path: str, voice: str) -> None:
    communicate = edge_tts.Communicate(text=text, voice=voice, rate="+6%")
    await communicate.save(out_path)


def main() -> None:
    if len(sys.argv) < 3:
        sys.exit(1)
    out_path = sys.argv[1]
    voice = sys.argv[2] if len(sys.argv) > 2 else "pt-BR-FranciscaNeural"
    text = sys.stdin.read().strip()
    if not text:
        sys.exit(1)
    asyncio.run(synthesize(text, out_path, voice))


if __name__ == "__main__":
    main()
