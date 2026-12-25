"""Client for a model running on this machine through mlx_lm.server."""

import difflib
import json
import re
import urllib.error
import urllib.request

DEFAULT_URL = "http://127.0.0.1:8080"
DEFAULT_MODEL = "lmstudio-community/Qwen3.6-35B-A3B-MLX-4bit"


class ModelError(RuntimeError):
    pass


class LocalModel:
    def __init__(self, model=DEFAULT_MODEL, url=DEFAULT_URL):
        self.model = model
        self.url = url
        self.last_usage = {}

    def chat(self, system, user, temperature=0.7, max_tokens=300):
        body = {
            "model": self.model,
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": user},
            ],
            "temperature": temperature,
            "max_tokens": max_tokens,
            # Qwen3 otherwise writes a long hidden monologue before answering.
            "chat_template_kwargs": {"enable_thinking": False},
        }
        request = urllib.request.Request(
            f"{self.url}/v1/chat/completions",
            data=json.dumps(body).encode(),
            headers={"Content-Type": "application/json"},
        )
        try:
            with urllib.request.urlopen(request, timeout=300) as response:
                data = json.load(response)
        except urllib.error.HTTPError as error:
            raise ModelError(f"Model server error {error.code}: {error.read().decode()}") from error
        except urllib.error.URLError as error:
            raise ModelError(
                f"No model server at {self.url}. Start it in another terminal and leave it open:\n"
                f"  mlx_lm.server --model {DEFAULT_MODEL}"
            ) from error
        self.last_usage = data.get("usage", {})
        return (data["choices"][0]["message"].get("content") or "").strip()

    def chat_json(self, system, user, keys, validate, attempts=3, temperature=0.7, **options):
        """Ask for JSON with these keys; retry when the reply isn't usable.

        Each retry is a little more random. At a low temperature the model
        would otherwise repeat exactly the same mistake.
        """
        for attempt in range(attempts):
            reply = self.chat(system, user, temperature=temperature + 0.3 * attempt, **options)
            match = re.search(r"\{.*\}", reply, re.DOTALL)
            try:
                return validate(_match_keys(_loads(match.group()), keys))
            except (AttributeError, KeyError, TypeError, ValueError):
                continue
        raise ModelError(f"No usable JSON after {attempts} tries. Last reply: {reply!r}")


def _loads(text):
    """json.loads, but forgiving of what models write and JSON forbids:
    +0.7, and real line breaks inside a longer reply."""
    try:
        return json.loads(text, strict=False)
    except ValueError:
        return json.loads(re.sub(r"(:\s*)\+(?=[\d.])", r"\1", text), strict=False)


def _match_keys(data, keys):
    """Forgive small spelling slips in key names, such as "arosal"."""
    matched = {}
    for name, value in data.items():
        close = difflib.get_close_matches(name.lower(), keys, n=1, cutoff=0.8)
        if close:
            matched.setdefault(close[0], value)
    return matched
