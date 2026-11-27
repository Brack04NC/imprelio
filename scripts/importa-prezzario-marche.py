#!/usr/bin/env python3
"""Validate the official Marche 2026 workbook and emit SQL without connecting to a database."""

import argparse
import hashlib
import io
import re
import sys
import uuid
import xml.etree.ElementTree as ET
import zipfile
from collections import Counter
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from pathlib import Path
from typing import NamedTuple


SOURCE_URL = 'https://www.regione.marche.it/Regione-Utile/Edilizia-e-Lavori-Pubblici/Prezzario-regionale-lavori-pubblici'
WORKBOOK_URL = 'https://www.regione.marche.it/portals/0/ITE/PREZZARIO/2026/File%204.xlsx'
WORKBOOK_SHA256 = '148e55cf620f754047e461986918646bc91975563f8827cc6ebc7c19caabf9a4'
EDITION = '2026'
REGION = '11'
NS = {'m': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
MAX_FILE_BYTES = 12 * 1024 ** 2
MAX_XML_BYTES = 35 * 1024 ** 2
CODE = re.compile(r'[A-Za-z0-9][A-Za-z0-9./_*-]{0,79}')
CONTROL = re.compile(r'[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]')


class CatalogRow(NamedTuple):
    number: int
    code: str
    description: str
    unit: str
    price_cents: int


def worksheet_text(node):
    if node is None:
        return ''
    return ''.join(text.text or '' for text in node.findall('.//m:t', NS))


def cell_value(cell, strings):
    if cell.get('t') == 'inlineStr':
        return worksheet_text(cell.find('m:is', NS))
    value = cell.findtext('m:v', default='', namespaces=NS)
    if cell.get('t') != 's':
        return value
    if not value.isdecimal() or int(value) >= len(strings):
        raise ValueError('Riferimento a una cella di testo non valido.')
    return strings[int(value)]


def cleaned(value):
    return CONTROL.sub(' ', value.replace('_x000D_', '\n')).strip()


def header_key(value):
    return re.sub(r'[^a-zàèéìòù]', '', cleaned(value).lower())


def cents(value, row_number):
    try:
        amount = Decimal(value)
        if not amount.is_finite() or amount > Decimal('999999999.99'):
            raise InvalidOperation
        if amount <= 0:
            return None
        rounded = amount.quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)
        # Excel often serializes a two-decimal value as 1085.1500000000001.
        if abs(amount - rounded) > Decimal('0.000001') or rounded <= 0:
            raise InvalidOperation
        return int(rounded * 100)
    except InvalidOperation as failure:
        raise ValueError(f'Prezzo unitario non valido alla riga {row_number}.') from failure


def read_workbook(data):
    with zipfile.ZipFile(io.BytesIO(data)) as workbook:
        members = workbook.infolist()
        if sum(member.file_size for member in members) > MAX_XML_BYTES:
            raise ValueError('Le dimensioni interne del foglio superano il limite.')
        manifest = ET.fromstring(workbook.read('xl/workbook.xml'))
        if [node.get('name') for node in manifest.findall('.//m:sheet', NS)] != ['Allegato2026']:
            raise ValueError('Il file deve contenere il foglio Allegato2026.')
        shared = ET.fromstring(workbook.read('xl/sharedStrings.xml'))
        strings = [worksheet_text(node) for node in shared.findall('m:si', NS)]
        sheet = ET.fromstring(workbook.read('xl/worksheets/sheet1.xml'))

    rows = []
    skipped = Counter()
    codes = set()
    for row in sheet.findall('m:sheetData/m:row', NS):
        number = int(row.get('r', '0'))
        cells = {
            re.sub(r'[0-9]+', '', cell.get('r', '')): cleaned(cell_value(cell, strings))
            for cell in row.findall('m:c', NS)
        }
        if number == 1:
            if not all(label in header_key(cells.get(column, '')) for column, label in (
                ('A', 'tariffa'), ('B', 'descrizione'), ('C', 'unitàdimisura'), ('D', 'prezzounitario'),
            )):
                raise ValueError('Le intestazioni del foglio sono diverse da quelle del prezzario Marche 2026.')
            continue

        code, description, unit, value = (cells.get(column, '') for column in 'ABCD')
        if not value:
            skipped['senza prezzo'] += 1
            continue
        if not unit:
            skipped['senza unità'] += 1
            continue
        price_cents = cents(value, number)
        if price_cents is None:
            skipped['con importo nullo o negativo'] += 1
            continue
        key = re.sub(r'\s+', '', code).upper()
        if number < 2 or len(code) > 80 or not CODE.fullmatch(key) or not 1 <= len(description) <= 8000 or len(unit) > 40:
            raise ValueError(f'Voce di catalogo non valida alla riga {number}.')
        if key in codes:
            raise ValueError(f'Codice tariffa duplicato alla riga {number}.')
        codes.add(key)
        rows.append(CatalogRow(number, code, description, unit, price_cents))

    if not rows:
        raise ValueError('Nessuna voce di catalogo importabile.')
    return rows, skipped


def sql_text(value):
    return "'" + value.replace("'", "''") + "'"


def sql_import(rows, fingerprint, reuse_reference=None):
    catalog = str(uuid.uuid5(uuid.NAMESPACE_URL, WORKBOOK_URL + '#sha256=' + fingerprint))
    preface = ('Prezzario Marche 2026', 'DGR 833 del 29 giugno 2026', SOURCE_URL, WORKBOOK_URL,
               '2026-07-01', '2026-12-31', fingerprint)
    yield 'begin;\nset local standard_conforming_strings = on;'
    yield (
        'insert into imprelio_private.regional_catalogs '
        '(id,region_code,edition,title,decision,source_url,workbook_url,valid_from,valid_to,sha256) values\n('
        + ','.join(map(sql_text, (catalog, REGION, EDITION, *preface)))
        + ') on conflict (id) do nothing;'
    )
    for offset in range(0, len(rows), 500):
        values = [f'({sql_text(catalog)},{number},{sql_text(code)},{sql_text(description)},{sql_text(unit)},{price})'
                  for number, code, description, unit, price in rows[offset:offset + 500]]
        yield ('insert into imprelio_private.regional_catalog_entries '
               '(catalog_id,source_row,code,description,unit,price_cents) values\n'
               + ',\n'.join(values) + '\non conflict (catalog_id,source_row) do nothing;')
    yield (
        'do $validate$ begin\n'
        f'  if (select count(*) from imprelio_private.regional_catalog_entries where catalog_id = {sql_text(catalog)}) <> {len(rows)} then\n'
        "    raise exception 'Numero di voci diverso dal foglio verificato';\n"
        '  end if;\nend $validate$;'
    )
    if reuse_reference is not None:
        yield (
            'update imprelio_private.regional_catalogs set published_at = now(), '
            f'reuse_reference = {sql_text(reuse_reference)} where id = {sql_text(catalog)} and published_at is null;'
        )
    yield 'commit;'


def main():
    parser = argparse.ArgumentParser(description='Convalida il file ufficiale Marche 2026 e scrive SQL su stdout. Il catalogo viene preparato come bozza.')
    parser.add_argument('xlsx', type=Path, help='Il file Excel ufficiale della Regione Marche.')
    parser.add_argument('--pubblica', action='store_true', help='Include nel SQL la pubblicazione del catalogo.')
    parser.add_argument('--riferimento-riuso', help='Licenza o autorizzazione documentata per la pubblicazione.')
    args = parser.parse_args()
    reference = (args.riferimento_riuso or '').strip()
    if args.pubblica and (not 1 <= len(reference) <= 700 or CONTROL.search(reference)):
        parser.error('Per pubblicare, indica un riferimento di riuso verificato con --riferimento-riuso.')
    if reference and not args.pubblica:
        parser.error('Il riferimento di riuso si associa alla pubblicazione del catalogo.')

    try:
        if args.xlsx.suffix.lower() != '.xlsx' or args.xlsx.stat().st_size > MAX_FILE_BYTES:
            raise ValueError('Seleziona un file XLSX di massimo 12 MB.')
        with args.xlsx.open('rb') as file:
            data = file.read(MAX_FILE_BYTES + 1)
        fingerprint = hashlib.sha256(data).hexdigest()
        if fingerprint != WORKBOOK_SHA256:
            raise ValueError('Il checksum del foglio è diverso da quello dell’edizione verificata.')
        rows, skipped = read_workbook(data)
        for statement in sql_import(rows, fingerprint, reference if args.pubblica else None):
            print(statement)
        summary = ', '.join(f'{count} {reason}' for reason, count in sorted(skipped.items()))
        print(f'{len(rows)} voci importabili. Righe escluse {summary or "nessuna"}.', file=sys.stderr)
    except (OSError, KeyError, ValueError, ET.ParseError, zipfile.BadZipFile) as failure:
        parser.exit(1, f'{failure}\n')


if __name__ == '__main__':
    main()
