//! Representação Rust estável do `GameState` v20 (passo 1 da migração,
//! ver `RUST-MIGRATION.md`): parser/serializer JSON sem dependências e
//! codec binário canônico, com ida-e-volta sem perda.
//!
//! A representação é genérica ([`Value`]) de propósito: ela carrega o
//! save inteiro — inclusive campos futuros/desconhecidos — sem precisar
//! de um struct espelhando cada campo de `engine.ts`. Os sistemas que
//! forem portados leem/escrevem pelos helpers de [`Value`]
//! (`get`/`get_mut`/`set`/`remove`/`as_f64`/`as_str`/...).
//!
//! # Formato binário (versão 1)
//!
//! ```text
//! magic        4 bytes   "MLST"
//! format_ver   u8        1
//! flags        u8        0 (reservado; qualquer outro valor é rejeitado)
//! string_table uvarint N, depois N × (uvarint len + bytes UTF-8)
//! root         um valor codificado (tags abaixo)
//! ```
//!
//! Tags de valor (1 byte):
//! - `0` null
//! - `1` false, `2` true
//! - `3` número: f64 em little-endian, pelos bits (`to_bits`), então
//!   `-0.0`, subnormais e qualquer f64 finito voltam idênticos
//! - `4` string comum: uvarint = índice na tabela de strings
//! - `5` string de catálogo: uvarint = índice global em
//!   `catalog::KNOWN_CATALOG_STRINGS` (ids conhecidos de
//!   buildings/crops/laws/...; ver `scripts/gen-rust-catalog.mjs`)
//! - `6` array: uvarint len + itens
//! - `7` objeto: uvarint len + pares (chave, valor), na ordem original;
//!   a chave usa as tags `4`/`5` (chaves como `"vinho"` em `goods` ou
//!   `"agricultores"` em `jobs` também viram índice de catálogo)
//!
//! Canônico: para o mesmo [`Value`], os bytes são sempre os mesmos —
//! tabela de strings em ordem de primeira aparição (percurso em
//! profundidade, chave antes do valor), sem duplicatas, uvarints LEB128
//! mínimos, ordem de objeto e chaves duplicadas preservadas. A
//! decodificação rejeita magic/versão/flags errados, uvarint não-mínimo
//! ou grande demais, índices fora da tabela, UTF-8 inválido, bytes
//! sobrando no fim e aninhamento acima de [`MAX_DEPTH`].
//!
//! # Versão do save
//!
//! [`encode_json`]/[`decode_to_json`] são a fronteira do save: se o objeto
//! de topo tiver o campo `version`, ele precisa ser o número `20`
//! ([`SAVE_VERSION`]); qualquer outro valor é erro. Objeto sem `version`
//! (estados de teste/parciais) é aceito — a migração de saves antigos
//! continua sendo responsabilidade do TS até o tick portar. As funções
//! genéricas [`encode_value`]/[`decode_value`]/[`parse_json`]/
//! [`write_json`] não impõem versão nenhuma.
//!
//! # JSON
//!
//! Parser estrito (gramática JSON completa: escapes, `\uXXXX` com pares
//! de substituição, números com expoente), sem dependências. Rejeita
//! BOM, caracteres de controle crus em string, surrogates solitários,
//! números fora da gramática e números que transbordam para infinito
//! (JSON não tem Infinity/NaN; o save nunca os contém). O serializer
//! emite UTF-8 cru (sem escapar unicode), escapa só o obrigatório e
//! formata f64 de forma que o parse devolve os mesmos bits; valor
//! não-finito em [`Value::Num`] é erro ao serializar/encodar.
//!
//! Integração: `lib.rs` precisa declarar `pub mod catalog;` e
//! `pub mod state;` (este módulo lê `crate::catalog`).

use crate::catalog::{known_catalog_index, known_catalog_str};

/// Magic do codec binário.
pub const MAGIC: &[u8; 4] = b"MLST";
/// Versão do formato binário (não confundir com a versão do save).
pub const FORMAT_VERSION: u8 = 1;
/// Versão do `GameState` que esta representação carrega.
pub const SAVE_VERSION: f64 = 20.0;
/// Teto de aninhamento aceito no parse/decode (o save real é raso;
/// o teto evita estouro de pilha com entrada hostil/corrompida).
pub const MAX_DEPTH: usize = 512;

const TAG_NULL: u8 = 0;
const TAG_FALSE: u8 = 1;
const TAG_TRUE: u8 = 2;
const TAG_NUM: u8 = 3;
const TAG_STR: u8 = 4;
const TAG_CATALOG_STR: u8 = 5;
const TAG_ARR: u8 = 6;
const TAG_OBJ: u8 = 7;

/// Valor JSON genérico. Objeto é vetor de pares: a ordem (e eventuais
/// chaves duplicadas) do documento original é preservada.
#[derive(Clone, Debug, PartialEq)]
pub enum Value {
    Null,
    Bool(bool),
    Num(f64),
    Str(String),
    Arr(Vec<Value>),
    Obj(Vec<(String, Value)>),
}

impl Value {
    pub fn is_null(&self) -> bool {
        matches!(self, Value::Null)
    }
    pub fn as_bool(&self) -> Option<bool> {
        match self {
            Value::Bool(b) => Some(*b),
            _ => None,
        }
    }
    pub fn as_f64(&self) -> Option<f64> {
        match self {
            Value::Num(n) => Some(*n),
            _ => None,
        }
    }
    /// Inteiro exato, se o número for integral e couber em i64.
    pub fn as_i64(&self) -> Option<i64> {
        let n = self.as_f64()?;
        if n.is_finite() && n.fract() == 0.0 && n >= i64::MIN as f64 && n <= i64::MAX as f64 {
            Some(n as i64)
        } else {
            None
        }
    }
    pub fn as_str(&self) -> Option<&str> {
        match self {
            Value::Str(s) => Some(s),
            _ => None,
        }
    }
    pub fn as_arr(&self) -> Option<&[Value]> {
        match self {
            Value::Arr(a) => Some(a),
            _ => None,
        }
    }
    pub fn as_arr_mut(&mut self) -> Option<&mut Vec<Value>> {
        match self {
            Value::Arr(a) => Some(a),
            _ => None,
        }
    }
    pub fn as_obj(&self) -> Option<&[(String, Value)]> {
        match self {
            Value::Obj(o) => Some(o),
            _ => None,
        }
    }
    pub fn as_obj_mut(&mut self) -> Option<&mut Vec<(String, Value)>> {
        match self {
            Value::Obj(o) => Some(o),
            _ => None,
        }
    }

    /// Campo de objeto pela chave (primeira ocorrência), se for objeto.
    pub fn get(&self, key: &str) -> Option<&Value> {
        self.as_obj()?.iter().find(|(k, _)| k == key).map(|(_, v)| v)
    }
    pub fn get_mut(&mut self, key: &str) -> Option<&mut Value> {
        self.as_obj_mut()?
            .iter_mut()
            .find(|(k, _)| k == key)
            .map(|(_, v)| v)
    }
    /// Atalhos tipados de campo: `state.num("gold")`, `state.text("weather")`.
    pub fn num(&self, key: &str) -> Option<f64> {
        self.get(key)?.as_f64()
    }
    pub fn text(&self, key: &str) -> Option<&str> {
        self.get(key)?.as_str()
    }
    pub fn boolean(&self, key: &str) -> Option<bool> {
        self.get(key)?.as_bool()
    }

    /// Grava campo de objeto: substitui a primeira ocorrência (devolvendo
    /// o valor antigo) ou acrescenta no fim. Fora de objeto, não faz nada
    /// e devolve `None` — quem chama decide se isso é erro.
    pub fn set(&mut self, key: &str, value: Value) -> Option<Value> {
        let obj = self.as_obj_mut()?;
        if let Some(slot) = obj.iter_mut().find(|(k, _)| k == key) {
            Some(std::mem::replace(&mut slot.1, value))
        } else {
            obj.push((key.to_string(), value));
            None
        }
    }
    /// Remove a primeira ocorrência da chave, devolvendo o valor.
    pub fn remove(&mut self, key: &str) -> Option<Value> {
        let obj = self.as_obj_mut()?;
        let pos = obj.iter().position(|(k, _)| k == key)?;
        Some(obj.remove(pos).1)
    }
    pub fn keys(&self) -> impl Iterator<Item = &str> {
        self.as_obj()
            .into_iter()
            .flat_map(|o| o.iter().map(|(k, _)| k.as_str()))
    }
}

impl From<bool> for Value {
    fn from(b: bool) -> Self {
        Value::Bool(b)
    }
}
impl From<f64> for Value {
    fn from(n: f64) -> Self {
        Value::Num(n)
    }
}
impl From<i64> for Value {
    fn from(n: i64) -> Self {
        Value::Num(n as f64)
    }
}
impl From<&str> for Value {
    fn from(s: &str) -> Self {
        Value::Str(s.to_string())
    }
}
impl From<String> for Value {
    fn from(s: String) -> Self {
        Value::Str(s)
    }
}

// ------------------------------------------------------------------- JSON

/// Parse JSON estrito. Não impõe versão de save (ver [`encode_json`]).
pub fn parse_json(bytes: &[u8]) -> Result<Value, String> {
    let text = std::str::from_utf8(bytes).map_err(|_| "JSON não é UTF-8 válido".to_string())?;
    let mut p = Parser {
        bytes: text.as_bytes(),
        pos: 0,
    };
    p.skip_ws();
    let value = p.value(0)?;
    p.skip_ws();
    if p.pos != p.bytes.len() {
        return Err(format!("bytes sobrando após o valor JSON na posição {}", p.pos));
    }
    Ok(value)
}

struct Parser<'a> {
    bytes: &'a [u8],
    pos: usize,
}

impl Parser<'_> {
    fn peek(&self) -> Option<u8> {
        self.bytes.get(self.pos).copied()
    }
    fn skip_ws(&mut self) {
        while matches!(self.peek(), Some(b' ' | b'\t' | b'\n' | b'\r')) {
            self.pos += 1;
        }
    }
    fn expect(&mut self, byte: u8) -> Result<(), String> {
        if self.peek() == Some(byte) {
            self.pos += 1;
            Ok(())
        } else {
            Err(format!("esperava '{}' na posição {}", byte as char, self.pos))
        }
    }
    fn literal(&mut self, lit: &str) -> Result<(), String> {
        if self.bytes[self.pos..].starts_with(lit.as_bytes()) {
            self.pos += lit.len();
            Ok(())
        } else {
            Err(format!("literal inválido na posição {}", self.pos))
        }
    }

    fn value(&mut self, depth: usize) -> Result<Value, String> {
        if depth > MAX_DEPTH {
            return Err("aninhamento JSON acima do teto".to_string());
        }
        match self.peek() {
            Some(b'n') => {
                self.literal("null")?;
                Ok(Value::Null)
            }
            Some(b't') => {
                self.literal("true")?;
                Ok(Value::Bool(true))
            }
            Some(b'f') => {
                self.literal("false")?;
                Ok(Value::Bool(false))
            }
            Some(b'"') => Ok(Value::Str(self.string()?)),
            Some(b'[') => {
                self.pos += 1;
                let mut items = Vec::new();
                self.skip_ws();
                if self.peek() == Some(b']') {
                    self.pos += 1;
                    return Ok(Value::Arr(items));
                }
                loop {
                    self.skip_ws();
                    items.push(self.value(depth + 1)?);
                    self.skip_ws();
                    match self.peek() {
                        Some(b',') => self.pos += 1,
                        Some(b']') => {
                            self.pos += 1;
                            return Ok(Value::Arr(items));
                        }
                        _ => return Err(format!("esperava ',' ou ']' na posição {}", self.pos)),
                    }
                }
            }
            Some(b'{') => {
                self.pos += 1;
                let mut pairs = Vec::new();
                self.skip_ws();
                if self.peek() == Some(b'}') {
                    self.pos += 1;
                    return Ok(Value::Obj(pairs));
                }
                loop {
                    self.skip_ws();
                    if self.peek() != Some(b'"') {
                        return Err(format!("chave de objeto precisa ser string na posição {}", self.pos));
                    }
                    let key = self.string()?;
                    self.skip_ws();
                    self.expect(b':')?;
                    self.skip_ws();
                    let val = self.value(depth + 1)?;
                    pairs.push((key, val));
                    self.skip_ws();
                    match self.peek() {
                        Some(b',') => self.pos += 1,
                        Some(b'}') => {
                            self.pos += 1;
                            return Ok(Value::Obj(pairs));
                        }
                        _ => return Err(format!("esperava ',' ou '}}' na posição {}", self.pos)),
                    }
                }
            }
            Some(b'-' | b'0'..=b'9') => self.number(),
            _ => Err(format!("valor JSON inválido na posição {}", self.pos)),
        }
    }

    fn number(&mut self) -> Result<Value, String> {
        let start = self.pos;
        if self.peek() == Some(b'-') {
            self.pos += 1;
        }
        match self.peek() {
            Some(b'0') => self.pos += 1,
            Some(b'1'..=b'9') => {
                while matches!(self.peek(), Some(b'0'..=b'9')) {
                    self.pos += 1;
                }
            }
            _ => return Err(format!("número inválido na posição {}", start)),
        }
        if self.peek() == Some(b'.') {
            self.pos += 1;
            if !matches!(self.peek(), Some(b'0'..=b'9')) {
                return Err(format!("fração sem dígitos na posição {}", start));
            }
            while matches!(self.peek(), Some(b'0'..=b'9')) {
                self.pos += 1;
            }
        }
        if matches!(self.peek(), Some(b'e' | b'E')) {
            self.pos += 1;
            if matches!(self.peek(), Some(b'+' | b'-')) {
                self.pos += 1;
            }
            if !matches!(self.peek(), Some(b'0'..=b'9')) {
                return Err(format!("expoente sem dígitos na posição {}", start));
            }
            while matches!(self.peek(), Some(b'0'..=b'9')) {
                self.pos += 1;
            }
        }
        let text = std::str::from_utf8(&self.bytes[start..self.pos]).unwrap();
        let n: f64 = text
            .parse()
            .map_err(|_| format!("número ilegível: {text}"))?;
        if !n.is_finite() {
            return Err(format!("número fora do f64 finito: {text}"));
        }
        Ok(Value::Num(n))
    }

    fn hex4(&mut self) -> Result<u32, String> {
        if self.pos + 4 > self.bytes.len() {
            return Err("escape \\u truncado".to_string());
        }
        let text = std::str::from_utf8(&self.bytes[self.pos..self.pos + 4]).unwrap();
        let v = u32::from_str_radix(text, 16)
            .map_err(|_| format!("escape \\u inválido: {text}"))?;
        self.pos += 4;
        Ok(v)
    }

    fn string(&mut self) -> Result<String, String> {
        self.expect(b'"')?;
        let mut out = String::new();
        loop {
            let byte = self.peek().ok_or("string JSON não terminada")?;
            match byte {
                b'"' => {
                    self.pos += 1;
                    return Ok(out);
                }
                b'\\' => {
                    self.pos += 1;
                    let esc = self.peek().ok_or("escape truncado")?;
                    self.pos += 1;
                    match esc {
                        b'"' => out.push('"'),
                        b'\\' => out.push('\\'),
                        b'/' => out.push('/'),
                        b'b' => out.push('\u{0008}'),
                        b'f' => out.push('\u{000c}'),
                        b'n' => out.push('\n'),
                        b'r' => out.push('\r'),
                        b't' => out.push('\t'),
                        b'u' => {
                            let hi = self.hex4()?;
                            if (0xd800..0xdc00).contains(&hi) {
                                // Par de substituição: exige \uDC00..\uDFFF em seguida.
                                if self.bytes[self.pos..].starts_with(b"\\u") {
                                    self.pos += 2;
                                    let lo = self.hex4()?;
                                    if !(0xdc00..0xe000).contains(&lo) {
                                        return Err("surrogate baixo inválido".to_string());
                                    }
                                    let c = 0x10000 + ((hi - 0xd800) << 10) + (lo - 0xdc00);
                                    out.push(char::from_u32(c).ok_or("codepoint inválido")?);
                                } else {
                                    return Err("surrogate alto solitário".to_string());
                                }
                            } else if (0xdc00..0xe000).contains(&hi) {
                                return Err("surrogate baixo solitário".to_string());
                            } else {
                                out.push(char::from_u32(hi).ok_or("codepoint inválido")?);
                            }
                        }
                        _ => return Err(format!("escape inválido na posição {}", self.pos - 1)),
                    }
                }
                0x00..=0x1f => {
                    return Err(format!(
                        "caractere de controle cru em string na posição {}",
                        self.pos
                    ));
                }
                _ => {
                    // Copia o caractere UTF-8 inteiro. NÃO usar
                    // from_utf8(&bytes[pos..]): valida o resto inteiro a
                    // cada caractere e vira O(n²) em save grande.
                    let b = self.bytes[self.pos];
                    let len = if b < 0x80 { 1 } else if b >= 0xf0 { 4 } else if b >= 0xe0 { 3 } else { 2 };
                    let end = (self.pos + len).min(self.bytes.len());
                    let c = std::str::from_utf8(&self.bytes[self.pos..end])
                        .ok()
                        .and_then(|t| t.chars().next())
                        .ok_or("UTF-8 inválido em string")?;
                    out.push(c);
                    self.pos += c.len_utf8();
                }
            }
        }
    }
}

/// Serializa para JSON compacto. Erro se houver número não-finito.
pub fn write_json(value: &Value) -> Result<Vec<u8>, String> {
    let mut out = String::new();
    write_value(value, &mut out, 0)?;
    Ok(out.into_bytes())
}

fn write_value(value: &Value, out: &mut String, depth: usize) -> Result<(), String> {
    if depth > MAX_DEPTH {
        return Err("aninhamento acima do teto ao serializar".to_string());
    }
    match value {
        Value::Null => out.push_str("null"),
        Value::Bool(true) => out.push_str("true"),
        Value::Bool(false) => out.push_str("false"),
        Value::Num(n) => {
            if !n.is_finite() {
                return Err("número não-finito não tem JSON".to_string());
            }
            // Display de f64 do Rust é o decimal mais curto que faz
            // parse de volta para os mesmos bits (inclui "-0").
            out.push_str(&format!("{n}"));
        }
        Value::Str(s) => write_string(s, out),
        Value::Arr(items) => {
            out.push('[');
            for (i, item) in items.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                write_value(item, out, depth + 1)?;
            }
            out.push(']');
        }
        Value::Obj(pairs) => {
            out.push('{');
            for (i, (k, v)) in pairs.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                write_string(k, out);
                out.push(':');
                write_value(v, out, depth + 1)?;
            }
            out.push('}');
        }
    }
    Ok(())
}

fn write_string(s: &str, out: &mut String) {
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\u{0008}' => out.push_str("\\b"),
            '\u{000c}' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
}

// ------------------------------------------------------------- binário

fn write_uvarint(out: &mut Vec<u8>, mut v: u64) {
    loop {
        let byte = (v & 0x7f) as u8;
        v >>= 7;
        if v == 0 {
            out.push(byte);
            return;
        }
        out.push(byte | 0x80);
    }
}

/// Codifica qualquer [`Value`] no formato binário canônico (sem checar
/// versão de save). Erro se houver número não-finito.
pub fn encode_value(value: &Value) -> Result<Vec<u8>, String> {
    // Tabela de strings: só as comuns (catálogo vai por índice global),
    // em ordem de primeira aparição, sem duplicata.
    let mut table: Vec<&str> = Vec::new();
    collect_strings(value, &mut table, 0)?;
    let mut out = Vec::new();
    out.extend_from_slice(MAGIC);
    out.push(FORMAT_VERSION);
    out.push(0); // flags
    write_uvarint(&mut out, table.len() as u64);
    for s in &table {
        write_uvarint(&mut out, s.len() as u64);
        out.extend_from_slice(s.as_bytes());
    }
    encode_into(value, &table, &mut out, 0)?;
    Ok(out)
}

fn collect_strings<'a>(value: &'a Value, table: &mut Vec<&'a str>, depth: usize) -> Result<(), String> {
    if depth > MAX_DEPTH {
        return Err("aninhamento acima do teto ao encodar".to_string());
    }
    match value {
        Value::Num(n) if !n.is_finite() => Err("número não-finito não encoda".to_string()),
        Value::Str(s) => {
            push_string(s, table);
            Ok(())
        }
        Value::Arr(items) => items.iter().try_for_each(|v| collect_strings(v, table, depth + 1)),
        Value::Obj(pairs) => pairs.iter().try_for_each(|(k, v)| {
            push_string(k, table);
            collect_strings(v, table, depth + 1)
        }),
        _ => Ok(()),
    }
}

fn push_string<'a>(s: &'a str, table: &mut Vec<&'a str>) {
    if known_catalog_index(s).is_none() && !table.contains(&s) {
        table.push(s);
    }
}

fn encode_string(s: &str, table: &[&str], out: &mut Vec<u8>) {
    if let Some(idx) = known_catalog_index(s) {
        out.push(TAG_CATALOG_STR);
        write_uvarint(out, idx as u64);
    } else {
        // collect_strings já garantiu presença na tabela.
        let idx = table.iter().position(|t| *t == s).unwrap_or(0);
        out.push(TAG_STR);
        write_uvarint(out, idx as u64);
    }
}

fn encode_into(value: &Value, table: &[&str], out: &mut Vec<u8>, depth: usize) -> Result<(), String> {
    if depth > MAX_DEPTH {
        return Err("aninhamento acima do teto ao encodar".to_string());
    }
    match value {
        Value::Null => out.push(TAG_NULL),
        Value::Bool(false) => out.push(TAG_FALSE),
        Value::Bool(true) => out.push(TAG_TRUE),
        Value::Num(n) => {
            out.push(TAG_NUM);
            out.extend_from_slice(&n.to_bits().to_le_bytes());
        }
        Value::Str(s) => encode_string(s, table, out),
        Value::Arr(items) => {
            out.push(TAG_ARR);
            write_uvarint(out, items.len() as u64);
            for item in items {
                encode_into(item, table, out, depth + 1)?;
            }
        }
        Value::Obj(pairs) => {
            out.push(TAG_OBJ);
            write_uvarint(out, pairs.len() as u64);
            for (k, v) in pairs {
                encode_string(k, table, out);
                encode_into(v, table, out, depth + 1)?;
            }
        }
    }
    Ok(())
}

/// Decodifica o formato binário. Rejeita qualquer desvio do canônico
/// descrito no topo do módulo.
pub fn decode_value(bytes: &[u8]) -> Result<Value, String> {
    let mut r = Reader { bytes, pos: 0 };
    if r.take(4)? != MAGIC {
        return Err("magic do save binário não confere".to_string());
    }
    let version = r.byte()?;
    if version != FORMAT_VERSION {
        return Err(format!("versão de formato binário não suportada: {version}"));
    }
    let flags = r.byte()?;
    if flags != 0 {
        return Err(format!("flags do save binário desconhecidas: {flags}"));
    }
    let table_len = r.count("tabela de strings")?;
    let mut table: Vec<String> = Vec::with_capacity(table_len.min(1 << 20));
    for _ in 0..table_len {
        let len = r.count("string da tabela")?;
        let raw = r.take(len)?;
        let s = std::str::from_utf8(raw)
            .map_err(|_| "string da tabela não é UTF-8".to_string())?;
        table.push(s.to_string());
    }
    let value = r.value(&table, 0)?;
    if r.pos != bytes.len() {
        return Err("bytes sobrando após o valor no save binário".to_string());
    }
    Ok(value)
}

struct Reader<'a> {
    bytes: &'a [u8],
    pos: usize,
}

impl Reader<'_> {
    fn byte(&mut self) -> Result<u8, String> {
        let b = *self.bytes.get(self.pos).ok_or("save binário truncado")?;
        self.pos += 1;
        Ok(b)
    }
    fn take(&mut self, n: usize) -> Result<&[u8], String> {
        if self.pos + n > self.bytes.len() {
            return Err("save binário truncado".to_string());
        }
        let slice = &self.bytes[self.pos..self.pos + n];
        self.pos += n;
        Ok(slice)
    }
    /// LEB128 mínimo, até u32 (contagens/índices do formato).
    fn uvarint(&mut self) -> Result<u32, String> {
        let mut value: u64 = 0;
        let mut shift = 0;
        loop {
            let byte = self.byte()?;
            let low = (byte & 0x7f) as u64;
            if shift == 28 && low > 0x0f {
                return Err("uvarint acima de u32".to_string());
            }
            value |= low << shift;
            if byte & 0x80 == 0 {
                // Mínimo: o último grupo não pode ser zero com continuação antes.
                if shift > 0 && low == 0 {
                    return Err("uvarint não-mínimo (não-canônico)".to_string());
                }
                return Ok(value as u32);
            }
            shift += 7;
            if shift > 28 {
                return Err("uvarint longo demais".to_string());
            }
        }
    }
    /// Contagem/len que precisa caber nos bytes restantes (cada item
    /// ocupa pelo menos 1 byte), para não alocar por número hostil.
    fn count(&mut self, what: &str) -> Result<usize, String> {
        let n = self.uvarint()? as usize;
        if n > self.bytes.len() - self.pos {
            return Err(format!("contagem impossível para {what}: {n}"));
        }
        Ok(n)
    }
    fn string(&mut self, table: &[String]) -> Result<String, String> {
        match self.byte()? {
            TAG_STR => {
                let idx = self.uvarint()? as usize;
                table
                    .get(idx)
                    .cloned()
                    .ok_or_else(|| format!("índice de string fora da tabela: {idx}"))
            }
            TAG_CATALOG_STR => {
                let idx = self.uvarint()?;
                known_catalog_str(idx)
                    .map(str::to_string)
                    .ok_or_else(|| format!("índice de catálogo fora da tabela: {idx}"))
            }
            tag => Err(format!("tag de string esperada, veio {tag}")),
        }
    }
    fn value(&mut self, table: &[String], depth: usize) -> Result<Value, String> {
        if depth > MAX_DEPTH {
            return Err("aninhamento acima do teto no save binário".to_string());
        }
        match self.byte()? {
            TAG_NULL => Ok(Value::Null),
            TAG_FALSE => Ok(Value::Bool(false)),
            TAG_TRUE => Ok(Value::Bool(true)),
            TAG_NUM => {
                let raw = self.take(8)?;
                let bits = u64::from_le_bytes(raw.try_into().unwrap());
                let n = f64::from_bits(bits);
                if !n.is_finite() {
                    return Err("número não-finito no save binário".to_string());
                }
                Ok(Value::Num(n))
            }
            TAG_STR | TAG_CATALOG_STR => {
                self.pos -= 1;
                Ok(Value::Str(self.string(table)?))
            }
            TAG_ARR => {
                let len = self.count("array")?;
                let mut items = Vec::with_capacity(len.min(1 << 20));
                for _ in 0..len {
                    items.push(self.value(table, depth + 1)?);
                }
                Ok(Value::Arr(items))
            }
            TAG_OBJ => {
                let len = self.count("objeto")?;
                let mut pairs = Vec::with_capacity(len.min(1 << 20));
                for _ in 0..len {
                    let key = self.string(table)?;
                    let val = self.value(table, depth + 1)?;
                    pairs.push((key, val));
                }
                Ok(Value::Obj(pairs))
            }
            tag => Err(format!("tag desconhecida no save binário: {tag}")),
        }
    }
}

// ------------------------------------------------------- fronteira save

fn check_save_version(value: &Value) -> Result<(), String> {
    // Sem `version` = estado de teste/parcial: aceito (documentado no topo).
    // Com `version`, precisa ser exatamente o save atual.
    if let Some(version) = value.get("version") {
        match version.as_f64() {
            Some(v) if v == SAVE_VERSION => Ok(()),
            _ => Err(format!(
                "versão de save não suportada: {:?} (esperado {SAVE_VERSION})",
                version
            )),
        }
    } else {
        Ok(())
    }
}

/// JSON do `GameState` v20 -> binário canônico. Valida `version == 20`
/// quando o campo existe no topo (ausente é aceito: estado de teste).
pub fn encode_json(bytes: &[u8]) -> Result<Vec<u8>, String> {
    let value = parse_json(bytes)?;
    check_save_version(&value)?;
    encode_value(&value)
}

/// Binário canônico -> JSON do `GameState` v20. Mesma regra de versão
/// de [`encode_json`].
pub fn decode_to_json(bytes: &[u8]) -> Result<Vec<u8>, String> {
    let value = decode_value(bytes)?;
    check_save_version(&value)?;
    write_json(&value)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn roundtrip_json(text: &str) -> Value {
        let value = parse_json(text.as_bytes()).unwrap();
        let bin = encode_value(&value).unwrap();
        let back = decode_value(&bin).unwrap();
        assert_eq!(back, value, "binário não voltou igual para {text}");
        // Canônico: encodar de novo dá os mesmos bytes.
        assert_eq!(encode_value(&back).unwrap(), bin);
        // JSON de volta faz parse para o mesmo valor.
        let json = write_json(&back).unwrap();
        assert_eq!(parse_json(&json).unwrap(), value);
        value
    }

    #[test]
    fn roundtrip_tipos_e_aninhamento() {
        roundtrip_json(r#"null"#);
        roundtrip_json(r#"true"#);
        roundtrip_json(r#"false"#);
        roundtrip_json(r#"[]"#);
        roundtrip_json(r#"{}"#);
        roundtrip_json(r#"[1,-2.5,1e10,0.1,-0,123456789.123456789]"#);
        roundtrip_json(
            r#"{"version":20,"kingdomName":"Reino do Sol","gold":123.45,"laws":["sopa","festas"],"threat":null,"jobs":{"agricultores":10,"lenhadores":4},"goods":{"vinho":3,"sal":0},"buildings":[{"type":"casa","built":1},{"type":"poco","built":0.5}],"ok":true}"#,
        );
    }

    #[test]
    fn ordem_de_objeto_e_chaves_duplicadas_preservadas() {
        let v = roundtrip_json(r#"{"z":1,"a":2,"z":3,"m":{"y":1,"b":2}}"#);
        let keys: Vec<&str> = v.keys().collect();
        assert_eq!(keys, ["z", "a", "z", "m"]);
        assert_eq!(v.num("z"), Some(1.0)); // get = primeira ocorrência
    }

    #[test]
    fn unicode_escapes_e_surrogates() {
        let v = roundtrip_json(r#""Verão 🌻 çãõ \"aspas\" \\ \n\t A""#);
        assert_eq!(v.as_str(), Some("Verão 🌻 çãõ \"aspas\" \\ \n\t A"));
        let emoji = parse_json(br#""\ud83c\udf3b""#).unwrap();
        assert_eq!(emoji.as_str(), Some("🌻"));
        assert!(parse_json(br#""\ud83c""#).is_err());
        assert!(parse_json(br#""\udf3b""#).is_err());
        assert!(parse_json("\"controle\u{0001}cru\"".as_bytes()).is_err());
    }

    #[test]
    fn numeros_pelos_bits() {
        for bits in [
            0.0f64.to_bits(),
            (-0.0f64).to_bits(),
            f64::MIN_POSITIVE.to_bits(),
            5e-324f64.to_bits(), // subnormal mínimo
            1.7976931348623157e308f64.to_bits(),
            0.1f64.to_bits(),
        ] {
            let v = Value::Num(f64::from_bits(bits));
            let back = decode_value(&encode_value(&v).unwrap()).unwrap();
            assert_eq!(back.as_f64().unwrap().to_bits(), bits);
            let json = write_json(&v).unwrap();
            assert_eq!(parse_json(&json).unwrap().as_f64().unwrap().to_bits(), bits);
        }
        assert!(parse_json(b"1e999").is_err()); // transborda p/ infinito
        assert!(write_json(&Value::Num(f64::NAN)).is_err());
        assert!(encode_value(&Value::Num(f64::INFINITY)).is_err());
    }

    #[test]
    fn string_de_catalogo_usa_tag_propria_e_nao_entra_na_tabela() {
        // "casa" é building conhecido; "nome-livre" não é catálogo.
        let bin = encode_json(br#"{"version":20,"type":"casa","kingdomName":"nome-livre"}"#).unwrap();
        assert_eq!(&bin[..4], MAGIC);
        assert_eq!(bin[4], FORMAT_VERSION);
        // A tabela guarda só as strings comuns: version, type, kingdomName,
        // nome-livre — "casa" viaja como índice de catálogo.
        let text = String::from_utf8_lossy(&bin);
        assert!(!text.contains("casa"), "id de catálogo vazou para a tabela: {bin:?}");
        assert!(text.contains("nome-livre"));
        let json = decode_to_json(&bin).unwrap();
        assert_eq!(
            parse_json(&json).unwrap().text("type"),
            Some("casa")
        );
    }

    #[test]
    fn versao_de_save_validada_quando_presente() {
        assert!(encode_json(br#"{"version":20,"gold":1}"#).is_ok());
        assert!(encode_json(br#"{"gold":1}"#).is_ok()); // teste sem version
        assert!(encode_json(br#"{"version":19}"#).is_err());
        assert!(encode_json(br#"{"version":"20"}"#).is_err());
        // Binário montado pela via genérica também é barrado na fronteira.
        let bin = encode_value(&parse_json(br#"{"version":21}"#).unwrap()).unwrap();
        assert!(decode_to_json(&bin).is_err());
    }

    #[test]
    fn json_invalido_rejeitado() {
        for bad in [
            "", "{", "[1,]", "{'a':1}", "01", "1.", ".5", "+1", "nul",
            "\"sem fim", "[1 2]", "{\"a\" 1}", "true false", "\u{feff}{}",
        ] {
            assert!(parse_json(bad.as_bytes()).is_err(), "aceitou {bad:?}");
        }
    }

    #[test]
    fn binario_corrompido_rejeitado() {
        let good = encode_json(br#"{"version":20,"gold":10,"laws":["sopa"]}"#).unwrap();
        assert!(decode_value(&[]).is_err());
        assert!(decode_value(&good[..good.len() - 1]).is_err()); // truncado
        let mut extra = good.clone();
        extra.push(0);
        assert!(decode_value(&extra).is_err()); // sobrando
        let mut magic = good.clone();
        magic[0] = b'X';
        assert!(decode_value(&magic).is_err());
        let mut ver = good.clone();
        ver[4] = 99;
        assert!(decode_value(&ver).is_err());
        let mut flags = good.clone();
        flags[5] = 1;
        assert!(decode_value(&flags).is_err());
        // Tag desconhecida como raiz, tabela vazia.
        let mut tag = Vec::new();
        tag.extend_from_slice(MAGIC);
        tag.extend_from_slice(&[FORMAT_VERSION, 0, 0, 0x7f]);
        assert!(decode_value(&tag).is_err());
        // Índice de catálogo fora da tabela.
        let mut idx = Vec::new();
        idx.extend_from_slice(MAGIC);
        idx.extend_from_slice(&[FORMAT_VERSION, 0, 0, TAG_CATALOG_STR]);
        write_uvarint(&mut idx, 999_999);
        assert!(decode_value(&idx).is_err());
        // Uvarint não-mínimo (0 codificado em dois bytes).
        let mut nonminimal = Vec::new();
        nonminimal.extend_from_slice(MAGIC);
        nonminimal.extend_from_slice(&[FORMAT_VERSION, 0, 0x80, 0x00, TAG_NULL]);
        assert!(decode_value(&nonminimal).is_err());
    }

    #[test]
    fn helpers_de_valor() {
        let mut v = parse_json(br#"{"gold":10,"laws":["sopa"],"nested":{"x":1}}"#).unwrap();
        assert_eq!(v.num("gold"), Some(10.0));
        assert_eq!(v.get("laws").unwrap().as_arr().unwrap().len(), 1);
        assert_eq!(v.set("gold", Value::Num(25.0)), Some(Value::Num(10.0)));
        assert_eq!(v.set("novo", Value::Bool(true)), None);
        assert_eq!(v.boolean("novo"), Some(true));
        v.get_mut("nested").unwrap().set("x", Value::Num(2.0));
        assert_eq!(v.get("nested").unwrap().num("x"), Some(2.0));
        assert_eq!(v.remove("gold"), Some(Value::Num(25.0)));
        assert_eq!(v.get("gold"), None);
        assert_eq!(Value::Num(3.0).as_i64(), Some(3));
        assert_eq!(Value::Num(3.5).as_i64(), None);
        assert!(Value::Null.is_null());
    }

    #[test]
    fn estado_grande_ida_e_volta() {
        // Save sintético no espírito do v20: muitos objetos repetindo
        // ids de catálogo (tabela deduplica, catálogo vai por índice).
        let mut buildings = String::new();
        for i in 0..500 {
            if i > 0 {
                buildings.push(',');
            }
            buildings.push_str(&format!(
                r#"{{"slotId":"b{i}","type":"casa","x":{},"y":{},"built":1}}"#,
                i * 10,
                i * 7
            ));
        }
        let json = format!(
            r#"{{"version":20,"kingdomName":"Reino 🌻","buildings":[{buildings}],"explored":"{}"}}"#,
            "01".repeat(2000)
        );
        let bin = encode_json(json.as_bytes()).unwrap();
        assert!(bin.len() < json.len(), "binário {} >= json {}", bin.len(), json.len());
        let back = decode_to_json(&bin).unwrap();
        assert_eq!(parse_json(&back).unwrap(), parse_json(json.as_bytes()).unwrap());
    }
}
