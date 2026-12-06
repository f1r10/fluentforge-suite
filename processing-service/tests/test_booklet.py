import fitz

from app.booklet import booklet_items, segment_native_booklet


def test_booklet_regions_keep_columns_and_skip_advertising():
    with fitz.open() as doc:
        cover = doc.new_page()
        cover.insert_text((50, 100), "4 sual var")
        page = doc.new_page()
        page.insert_text((40, 100), "1. First question")
        page.insert_text((55, 120), "1. Nested statement")
        page.insert_text((55, 140), "A) First B) Second")
        page.insert_text((40, 250), "2. Second question")
        page.insert_text((55, 270), "A) First B) Second")
        page.insert_text((310, 100), "3. Third question")
        page.insert_text((325, 120), "A) First B) Second")
        page.insert_text((310, 250), "4.")
        page.draw_rect(fitz.Rect(330, 280, 390, 320))
        advert = doc.new_page()
        advert.insert_text((40, 100), "1. Advertising list")
        items = segment_native_booklet(doc)
        assert [row["number"] for row in items] == [1, 2, 3, 4]
        assert all(row["page"] == 2 for row in items)
        assert "Nested statement" in items[0]["text"]
        assert "Third question" not in items[0]["text"]
        assert items[-1]["visual_required"]
        assert items[0]["crop"]["height"] > .1


def test_booklet_does_not_guess_missing_number_or_unannounced_count():
    with fitz.open() as doc:
        cover = doc.new_page()
        cover.insert_text((50, 100), "3 sual var")
        page = doc.new_page()
        page.insert_text((40, 100), "1. First")
        page.insert_text((40, 250), "3. Third")
        assert segment_native_booklet(doc) == []
    with fitz.open() as doc:
        doc.new_page()
        page = doc.new_page()
        page.insert_text((40, 100), "1. First")
        assert segment_native_booklet(doc) == []


def test_booklet_parser_preserves_nested_numbering_and_compact_choices():
    segments = [{"number": 13, "page": 4, "text": "13. Select events:\n1.First event\n2.Second event\n3.Third event\nA)1, 3      B)3, 4       C)2, 3\nD)1,2       E)2,4", "visual_required": False, "crop": {"x": .1, "y": .2, "width": .4, "height": .3}}]
    item = booklet_items(segments)[0]
    payload = item["payload"]
    assert payload["source_question_number"] == 13
    assert "1.First event" in payload["prompt"]
    assert [o["id"] for o in payload["payload"]["options"]] == list("abcde")
    assert [o["text"] for o in payload["payload"]["options"]] == ["1, 3", "3, 4", "2, 3", "1,2", "2,4"]
    assert payload["answer_key"]["correct"] == []
    assert item["crop"] == segments[0]["crop"]


def test_booklet_parser_flags_duplicate_labels_and_preserves_visual_tasks():
    items = booklet_items([
        {"number": 41, "page": 7, "text": "41. Select:\nA) First\nB) Second\nC) Third\nC) Fourth\nE) Fifth", "visual_required": False, "crop": None},
        {"number": 44, "page": 7, "text": "44.", "visual_required": True, "crop": None},
    ])
    assert any("Non-sequential" in w for w in items[0]["payload"]["import_warnings"])
    assert items[1]["payload"]["visual_required"]
    assert len(items[1]["payload"]["payload"]["options"]) == 5
    assert items[1]["payload"]["answer_key"]["correct"] == []


def test_document_worker_uses_booklet_parser(monkeypatch, tmp_path):
    from app import worker

    source = tmp_path / "history.pdf"
    with fitz.open() as doc:
        cover = doc.new_page()
        cover.insert_text((50, 100), "2 sual var")
        page = doc.new_page()
        page.insert_text((40, 100), "1. First question")
        page.insert_text((55, 120), "1.First statement")
        page.insert_text((55, 140), "A) First  B) Second")
        page.insert_text((310, 100), "2.")
        page.draw_rect(fitz.Rect(330, 130, 390, 180))
        doc.save(source)
    events = []
    monkeypatch.setattr(worker, "_download_source", lambda *args: source)
    monkeypatch.setattr(worker, "update_job", lambda job_id, **kwargs: events.append(kwargs))
    worker._process_document_import({
        "id": "test",
        "request": {"source_url": "http://test/history.pdf", "filename": "history.pdf",
                    "profile": {"history_booklet": True, "expected_content": "questions"}, "mode": "review"},
    })
    final = events[-1]
    assert final["status"] == "needs_review"
    assert final["extraction_method"] == "pdf_native_booklet"
    items = final["result"]["items"]
    assert len(items) == 2
    assert "1.First statement" in items[0]["payload"]["prompt"]
    assert [o["text"] for o in items[0]["payload"]["payload"]["options"]] == ["First", "Second"]
    assert items[1]["payload"]["visual_required"]
    assert items[1]["payload"]["prompt"] == "2. Sualın orijinal şəklinə baxın."
    assert not source.exists()
