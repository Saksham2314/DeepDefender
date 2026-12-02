"""Deterministic safety net for unambiguous swear / abuse words.

The model decides the class (NAG / CAG / OAG) and finds contextual abuse. This
list only guarantees that well-known swear words are always *marked* (as
"profanity" spans), even when the model overlooks one in a long or casual
comment. It never changes the classification, so a casual swear word in a
friendly comment is still NAG (and only hidden if the user chose "Hide all
swear & 18+ words").

Kept deliberately to words that are offensive in essentially every context.
Ambiguous Hinglish (e.g. "chod do" = "leave it", "kutta" = dog, "saala" =
brother-in-law) is left to the model.
"""

from __future__ import annotations

import re

# Roman script (English + Hinglish), matched as whole words, case-insensitive.
_ROMAN = [
    # English
    r"f+u+c+k+\w*", r"f[\*#@]+c?k\w*", r"motherf\w+", r"mofo", r"wtf", r"stfu",
    r"shit(?:s|ty|tier|tiest|head\w*|hole\w*|post\w*|show\w*|load\w*|ting|ted|ter\w*|face)?",
    r"sh[\*#@]+t\w*", r"bullshit\w*", r"horseshit",
    r"bitch\w*", r"b[\*!1]tch\w*", r"bastard\w*", r"asshole\w*", r"arsehole\w*", r"dickhead\w*",
    r"cunt\w*", r"whore\w*", r"slut\w*", r"wanker\w*", r"twat\w*", r"retard(?:ed|s)?",
    r"porn\w*", r"nudes",
    # Hinglish
    r"chutiy\w*", r"chutia\w*", r"chootiy\w*", r"ch[\*u]+t[i1]ya\w*", r"choot", r"chut",
    r"madarch\w*", r"maderch\w*", r"maadarch\w*", r"madarjaat\w*",
    r"behench\w*", r"behnch\w*", r"bahench\w*", r"bhench\w*", r"benchod\w*", r"bhenchod\w*",
    r"bhosd\w*", r"bhosad\w*", r"bhosr\w*",
    r"gandu\w*", r"gaandu\w*", r"gaand\w*",
    r"lund\w*", r"lauda\w*", r"laude", r"lavda\w*", r"lawda\w*", r"lodu", r"chodu",
    r"randi\w*", r"raand\w*", r"harami\w*", r"haraami\w*", r"haramkhor\w*", r"haraamkhor\w*",
    r"bsdk\w*", r"bkl", r"bkc", r"mkc", r"jhaatu", r"jhant\w*", r"jhaant\w*",
    r"bhadw\w*", r"bhadve", r"kutiya", r"chinal\w*", r"chudai", r"chudakk?ad\w*",
]
_ROMAN_RE = re.compile(r"(?<![\w])(?:" + "|".join(_ROMAN) + r")(?![\w])", re.IGNORECASE)

# "bc" / "mc" are the most common Hinglish abuse abbreviations, but "300 BC" and
# "MC" (emcee) exist: standalone only, "bc" never right after a number, and
# "mc" only in lower case (as it is typed as abuse).
_ABBR_RE = re.compile(r"(?<![\w])(?<!\d )(?:[bB][cC]|mc)(?![\w])")

# Devanagari: stems, with any following Devanagari letters/marks (inflections).
_DEVA = [
    "चूतिया", "चुतिया", "चूतिये", "चुतिये", "मादरचोद", "मादरजात", "बहनचोद", "बहन चोद", "भेनचोद", "भैनचोद",
    "भोसड़ी", "भोसडी", "भोसड़ा", "गांडू", "गाँडू", "गांड", "गाँड", "लौड़ा", "लौडा", "लौड़े", "लोड़ू",
    "रंडी", "रण्डी", "हरामी", "हरामखोर", "भड़वा", "भडवा", "भड़वे", "कुतिया", "झाटू", "चुदाई",
]
_DEVA_RE = re.compile(r"(?<![ऀ-ॿ])(?:" + "|".join(map(re.escape, _DEVA)) + r")[ऀ-ॿ]*")


def lexicon_matches(text: str) -> list[tuple[int, int]]:
    """Code-point (Python str) offsets of unambiguous swear / abuse words."""
    out = [(m.start(), m.end()) for rx in (_ROMAN_RE, _ABBR_RE, _DEVA_RE) for m in rx.finditer(text)]
    out.sort()
    merged: list[tuple[int, int]] = []
    for s, e in out:
        if merged and s <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(merged[-1][1], e))
        else:
            merged.append((s, e))
    return merged
