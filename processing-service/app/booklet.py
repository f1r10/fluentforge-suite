"""Conservative native-text exam booklet segmentation.

Only use this layout when the cover declares a question count and
every question number is found in sequence in the original geometry.
"""
import re

import fitz

_COUNT = re.compile(r"\b(\d{1,3})\s*(?:ədəd\s+)?sual\s+var\b", re.IGNORECASE)
_NUMBER = re.compile(r"^\s*(\d{1,3})\s*[.)](?:\s*|$)")


def segment_native_booklet(doc):
    if len(doc) < 2:
        return []
    count_match = _COUNT.search(doc[0].get_text())
    if not count_match:
        return []
    count = int(count_match.group(1))
    if not 2 <= count <= 500:
        return []
    result = []
    expected = 1
    two_column = False
    for page_index in range(1, len(doc)):
        page = doc[page_index]
        rect = page.rect
        if page.rotation or rect.width <= 0 or rect.height <= 0:
            return []
        mid = rect.x0 + rect.width / 2
        top = rect.y0 + rect.height * .055
        bottom = rect.y0 + rect.height * .925
        lines = []
        for block in page.get_text("dict", flags=fitz.TEXTFLAGS_TEXT)["blocks"]:
            for line in block.get("lines", []):
                text = "".join(s["text"] for s in line["spans"]).strip()
                if text:
                    lines.append((fitz.Rect(line["bbox"]), text))
        numbered = [(box, int(m.group(1))) for box, text in lines
                    if top <= box.y0 < bottom and (m := _NUMBER.match(text))]
        columns = [[(box,n) for box,n in numbered if (box.x0 >= mid)==right] for right in (False,True)]
        if not any(columns):
            continue
        anchors = []
        for col in columns:
            if not col:
                anchors.append([])
                continue
            left = min(box.x0 for box,_ in col)
            anchors.append(sorted([(box,n) for box,n in col if box.x0 <= left+6], key=lambda row:row[0].y0))
        if expected == 1 and not any(n==1 for col in anchors for _,n in col):
            continue
        if anchors[0] and anchors[1]:
            two_column = True
        images = [fitz.Rect(info["bbox"]) for info in page.get_image_info()]
        for col_index, col in enumerate(anchors):
            for i, (box,n) in enumerate(col):
                if n != expected:
                    return []
                left = mid if col_index else rect.x0 + 0.025*rect.width
                right = (mid if two_column else rect.x1-0.025*rect.width) if not col_index else rect.x1-0.025*rect.width
                y1 = col[i+1][0].y0-1 if i+1<len(col) else bottom
                crop = fitz.Rect(left, max(top,box.y0-2),right,y1)
                if crop.is_empty:
                    return []
                text = page.get_text("text",clip=crop).strip()
                if not text:
                    return []
                # Ignore page-wide watermarks and footer logos. Mark question
                # images and standalone-number diagram tasks for manual review.
                visual = bool(re.fullmatch(r"\s*\d+[.)]\s*", text.splitlines()[0]))
                for image in images:
                    if image.width > .72*rect.width or image.y0 >= bottom or image.get_area() <= 0:
                        continue
                    if (image & crop).get_area() / image.get_area() >= .7:
                        visual = True
                result.append({"number":n,"page":page_index+1,"text":text,"visual_required":visual,"crop":{"x":(crop.x0-rect.x0)/rect.width,"y":(crop.y0-rect.y0)/rect.height,"width":crop.width/rect.width,"height":crop.height/rect.height}})
                expected += 1
                if expected>count:
                    return result
    return []


# Numbered sub-statements are part of the question, not new questions.
# Accept row-start choices and choices aligned on the same row with spaces.
_CHOICE = re.compile(r"(?:^|[ \t]{2,})([A-F])(?:[ \t]*\)|\.[ \t]+)[ \t]*", re.MULTILINE)


def booklet_items(segments: list[dict]) -> list[dict]:
    items = []
    for segment in segments:
        number = segment["number"]
        body = re.sub(r"^\s*\d{1,3}\s*[.)]\s*", "", segment["text"], count=1)
        # The native text layer of some Azerbaijani PDFs maps these glyphs
        # incorrectly. Restore the letters, not the source's spelling.
        body = body.translate(str.maketrans({"Ġ": "İ", "ġ": "Ş", "Ģ": "ş"}))
        markers = list(_CHOICE.finditer(body))
        prompt = body[:markers[0].start()].strip() if markers else body.strip()
        options = [
            {"id": m.group(1).lower(), "text": " ".join(
                body[m.end():markers[i+1].start() if i+1<len(markers) else len(body)].split()
            )}
            for i,m in enumerate(markers)
        ]
        warnings = []
        visual = segment["visual_required"]
        if visual:
            # The crop contains the whole task including any diagram and
            # its choice labels. Never merge diagram text into the last choice.
            prompt = f"{number}. Sualın orijinal şəklinə baxın."
            if len(options) < 2:
                options = [{"id": letter.lower(), "text": letter} for letter in "ABCDE"]
                warnings.append("Suggested A–E labels only; confirm the actual number of image choices.")
            else:
                options = [{"id": o["id"], "text": o["id"].upper()} for o in options]
            warnings.append("Visual source required: attach the complete question image and verify all choices.")
        if not prompt:
            prompt = f"{number}. Sualın orijinal mənbəyini yoxlayın."
            warnings.append("Source layout requires manual reconstruction.")
        if len(options) < 2 or any(not o["text"] for o in options):
            warnings.append("Incomplete choice extraction; repair from original source.")
        ids = [o["id"] for o in options]
        if ids and ids != list("abcdef"[:len(ids)]):
            warnings.append("Non-sequential source option labels; check and repair from original.")
        payload = {
            "question_type": "single_choice" if len(options) >= 2 else "short_answer",
            "prompt": prompt,
            "payload": {"options": options},
            "answer_key": {"correct": []},
            "source_question_number": number,
            "visual_required": visual,
            "import_warnings": warnings,
            "status": "draft",
        }
        items.append({"item_type": "question", "page": segment["page"], "sheet": None,
                      "crop": segment["crop"], "confidence": .55 if warnings else .72, "payload": payload})
    return items
