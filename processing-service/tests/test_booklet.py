import fitz

from app.booklet import segment_native_booklet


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
