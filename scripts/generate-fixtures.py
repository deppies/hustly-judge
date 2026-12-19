"""Build the six synthetic Vietnamese PDFs from mock-data.json."""
import argparse
import json
from pathlib import Path
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas
from reportlab.platypus import Paragraph, Table, TableStyle


def draw_paragraph(pdf, value, x, y, width, style):
    line = Paragraph(escape(value), style)
    _, height = line.wrap(width, 500)
    line.drawOn(pdf, x, y - height)
    return y - height


def make_document(root, fixture):
    output = root / fixture['path']
    output.parent.mkdir(exist_ok=True)
    pdf = canvas.Canvas(str(output), pagesize=A4, invariant=True)
    pdf.setTitle(fixture['name'])
    pdf.setAuthor('Hustly Judge — dữ liệu giả lập')
    width, height = A4
    navy = colors.HexColor('#12293f')
    teal = colors.HexColor('#057767')
    body = ParagraphStyle('Body', fontName='Demo Sans', fontSize=11, leading=17, alignment=TA_LEFT, textColor=navy)
    heading = ParagraphStyle('Heading', fontName='Demo Sans', fontSize=22, leading=28, textColor=navy)
    for page in fixture['pages']:
        title, *lines = page['text'].splitlines()
        pdf.setFillColor(teal)
        pdf.rect(0, height - 8, width, 8, fill=1, stroke=0)
        pdf.setFont('Demo Sans', 10)
        pdf.drawString(46, height - 56, 'HUSTLY JUDGE   /   DỮ LIỆU GIẢ LẬP')
        y = draw_paragraph(pdf, title, 46, height - 85, width - 92, heading) - 21
        index = 0
        while index < len(lines):
            text = lines[index]
            if ' | ' in text and index + 1 < len(lines) and ' | ' in lines[index + 1]:
                table = Table([text.split(' | '), lines[index + 1].split(' | ')], colWidths=[250, 75, 75])
                table.setStyle(TableStyle([
                    ('FONTNAME', (0, 0), (-1, -1), 'Demo Sans'),
                    ('FONTSIZE', (0, 0), (-1, -1), 10),
                    ('TEXTCOLOR', (0, 0), (-1, 0), colors.white),
                    ('BACKGROUND', (0, 0), (-1, 0), teal),
                    ('BACKGROUND', (0, 1), (-1, 1), colors.HexColor('#e5f3f0')),
                    ('TOPPADDING', (0, 0), (-1, -1), 9),
                    ('BOTTOMPADDING', (0, 0), (-1, -1), 9),
                    ('ALIGN', (1, 0), (-1, -1), 'RIGHT'),
                ]))
                _, table_height = table.wrap(width - 92, 500)
                table.drawOn(pdf, 46, y - table_height)
                y -= table_height + 11
                index += 2
                continue
            y = draw_paragraph(pdf, text, 46, y, width - 92, body) - 8
            index += 1
        if y < 55:
            raise ValueError(f'Fixture does not fit on its intended page: {fixture["name"]}')
        pdf.setFillColor(teal)
        pdf.setFont('Demo Sans', 9)
        pdf.drawRightString(width - 46, 35, f'Trang {page["page"]} / {len(fixture["pages"])}')
        pdf.showPage()
    pdf.save()


def main():
    args = argparse.ArgumentParser()
    args.add_argument('--font', type=Path, required=True, help='TTF with Vietnamese glyphs and embedding permission')
    options = args.parse_args()
    pdfmetrics.registerFont(TTFont('Demo Sans', str(options.font)))
    root = Path(__file__).resolve().parent.parent
    data = json.loads((root / 'mock-data.json').read_text(encoding='utf-8'))
    for fixture in data['fixtures'].values():
        make_document(root, fixture)


if __name__ == '__main__':
    main()
