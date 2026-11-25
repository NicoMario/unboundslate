//! Formulas for database properties (Notion-style), evaluated per row.
//!
//! `value * probability / 100`, `if(status == "Won", value, 0)`,
//! `days_until(due_date) < 7`, `round(progress * 100) + "%"`,
//! `prop("Close date")`. Properties are referenced by key (or by name with
//! `prop("...")`); numbers, text, booleans and dates (`YYYY-MM-DD`).

use chrono::NaiveDate;
use serde_json::Value as Json;

#[derive(Debug, Clone, PartialEq)]
pub enum V {
    Num(f64),
    Text(String),
    Bool(bool),
    Date(NaiveDate),
    Null,
}

impl V {
    pub fn from_json(v: &Json) -> V {
        match v {
            Json::Null => V::Null,
            Json::Bool(b) => V::Bool(*b),
            Json::Number(n) => V::Num(n.as_f64().unwrap_or(0.0)),
            Json::String(s) => match NaiveDate::parse_from_str(s.get(..10).unwrap_or(s), "%Y-%m-%d") {
                Ok(d) if s.len() == 10 || s.as_bytes().get(10) == Some(&b'T') => V::Date(d),
                _ => V::Text(s.clone()),
            },
            Json::Array(a) => V::Text(a.iter().map(|x| x.as_str().map(str::to_string).unwrap_or_else(|| x.to_string())).collect::<Vec<_>>().join(", ")),
            Json::Object(_) => V::Text(v.to_string()),
        }
    }

    pub fn to_json(&self) -> Json {
        match self {
            V::Num(n) if n.is_finite() => serde_json::Number::from_f64((n * 1e6).round() / 1e6).map(Json::Number).unwrap_or(Json::Null),
            V::Num(_) => Json::Null,
            V::Text(s) => Json::String(s.clone()),
            V::Bool(b) => Json::Bool(*b),
            V::Date(d) => Json::String(d.format("%Y-%m-%d").to_string()),
            V::Null => Json::Null,
        }
    }

    fn num(&self) -> Option<f64> {
        match self {
            V::Num(n) => Some(*n),
            V::Bool(b) => Some(if *b { 1.0 } else { 0.0 }),
            V::Text(s) => s.trim().parse().ok(),
            _ => None,
        }
    }

    fn truthy(&self) -> bool {
        match self {
            V::Bool(b) => *b,
            V::Num(n) => *n != 0.0,
            V::Text(s) => !s.is_empty(),
            V::Date(_) => true,
            V::Null => false,
        }
    }

    fn text(&self) -> String {
        match self {
            V::Num(n) if n.fract() == 0.0 && n.abs() < 1e15 => format!("{}", *n as i64),
            V::Num(n) => format!("{n}"),
            V::Text(s) => s.clone(),
            V::Bool(b) => b.to_string(),
            V::Date(d) => d.format("%Y-%m-%d").to_string(),
            V::Null => String::new(),
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
enum Tok {
    Num(f64),
    Str(String),
    Ident(String),
    Op(&'static str),
    LParen,
    RParen,
    Comma,
}

fn lex(src: &str) -> Result<Vec<Tok>, String> {
    let c: Vec<char> = src.chars().collect();
    let mut i = 0;
    let mut out = Vec::new();
    while i < c.len() {
        let ch = c[i];
        if ch.is_whitespace() {
            i += 1;
        } else if ch.is_ascii_digit() || (ch == '.' && c.get(i + 1).is_some_and(|d| d.is_ascii_digit())) {
            let start = i;
            while i < c.len() && (c[i].is_ascii_digit() || c[i] == '.') {
                i += 1;
            }
            let s: String = c[start..i].iter().collect();
            out.push(Tok::Num(s.parse().map_err(|_| format!("bad number `{s}`"))?));
        } else if ch == '"' || ch == '\'' {
            let q = ch;
            i += 1;
            let start = i;
            while i < c.len() && c[i] != q {
                i += 1;
            }
            if i >= c.len() {
                return Err("unclosed text".into());
            }
            out.push(Tok::Str(c[start..i].iter().collect()));
            i += 1;
        } else if ch.is_alphabetic() || ch == '_' {
            let start = i;
            while i < c.len() && (c[i].is_alphanumeric() || c[i] == '_') {
                i += 1;
            }
            out.push(Tok::Ident(c[start..i].iter().collect()));
        } else {
            let two: String = c[i..(i + 2).min(c.len())].iter().collect();
            let op = match two.as_str() {
                "==" => Some("=="),
                "!=" => Some("!="),
                "<=" => Some("<="),
                ">=" => Some(">="),
                "&&" => Some("&&"),
                "||" => Some("||"),
                _ => None,
            };
            if let Some(op) = op {
                out.push(Tok::Op(op));
                i += 2;
                continue;
            }
            out.push(match ch {
                '+' => Tok::Op("+"),
                '-' => Tok::Op("-"),
                '*' => Tok::Op("*"),
                '/' => Tok::Op("/"),
                '%' => Tok::Op("%"),
                '<' => Tok::Op("<"),
                '>' => Tok::Op(">"),
                '!' => Tok::Op("!"),
                '=' => Tok::Op("=="),
                '(' => Tok::LParen,
                ')' => Tok::RParen,
                ',' => Tok::Comma,
                other => return Err(format!("unexpected `{other}`")),
            });
            i += 1;
        }
    }
    Ok(out)
}

#[derive(Debug, Clone)]
enum Expr {
    Lit(V),
    Ref(String),
    Unary(&'static str, Box<Expr>),
    Bin(&'static str, Box<Expr>, Box<Expr>),
    Call(String, Vec<Expr>),
}

struct Parser {
    t: Vec<Tok>,
    i: usize,
}

impl Parser {
    fn peek(&self) -> Option<&Tok> {
        self.t.get(self.i)
    }
    fn next(&mut self) -> Option<Tok> {
        let t = self.t.get(self.i).cloned();
        self.i += 1;
        t
    }
    fn bin(&mut self, ops: &[&'static str], sub: fn(&mut Self) -> Result<Expr, String>) -> Result<Expr, String> {
        let mut left = sub(self)?;
        while let Some(Tok::Op(op)) = self.peek() {
            let op = *op;
            if !ops.contains(&op) {
                break;
            }
            self.i += 1;
            left = Expr::Bin(op, Box::new(left), Box::new(sub(self)?));
        }
        Ok(left)
    }
    fn or(&mut self) -> Result<Expr, String> {
        self.bin(&["||"], Self::and)
    }
    fn and(&mut self) -> Result<Expr, String> {
        self.bin(&["&&"], Self::cmp)
    }
    fn cmp(&mut self) -> Result<Expr, String> {
        self.bin(&["==", "!=", "<", "<=", ">", ">="], Self::add)
    }
    fn add(&mut self) -> Result<Expr, String> {
        self.bin(&["+", "-"], Self::mul)
    }
    fn mul(&mut self) -> Result<Expr, String> {
        self.bin(&["*", "/", "%"], Self::unary)
    }
    fn unary(&mut self) -> Result<Expr, String> {
        if let Some(Tok::Op(op @ ("-" | "!"))) = self.peek() {
            let op = *op;
            self.i += 1;
            return Ok(Expr::Unary(op, Box::new(self.unary()?)));
        }
        self.primary()
    }
    fn primary(&mut self) -> Result<Expr, String> {
        match self.next() {
            Some(Tok::Num(n)) => Ok(Expr::Lit(V::Num(n))),
            Some(Tok::Str(s)) => Ok(Expr::Lit(V::Text(s))),
            Some(Tok::Ident(name)) => {
                if self.peek() == Some(&Tok::LParen) {
                    self.i += 1;
                    let mut args = Vec::new();
                    if self.peek() != Some(&Tok::RParen) {
                        loop {
                            args.push(self.or()?);
                            match self.next() {
                                Some(Tok::Comma) => continue,
                                Some(Tok::RParen) => break,
                                _ => return Err(format!("`{name}(`: expected `,` or `)`")),
                            }
                        }
                    } else {
                        self.i += 1;
                    }
                    Ok(Expr::Call(name.to_ascii_lowercase(), args))
                } else {
                    match name.as_str() {
                        "true" => Ok(Expr::Lit(V::Bool(true))),
                        "false" => Ok(Expr::Lit(V::Bool(false))),
                        _ => Ok(Expr::Ref(name)),
                    }
                }
            }
            Some(Tok::LParen) => {
                let e = self.or()?;
                match self.next() {
                    Some(Tok::RParen) => Ok(e),
                    _ => Err("missing `)`".into()),
                }
            }
            other => Err(format!("unexpected {}", other.map(|t| format!("{t:?}")).unwrap_or_else(|| "end".into()))),
        }
    }
}

/// A parsed formula.
#[derive(Debug, Clone)]
pub struct Formula(Expr);

impl Formula {
    pub fn parse(src: &str) -> Result<Self, String> {
        let mut p = Parser { t: lex(src)?, i: 0 };
        let e = p.or()?;
        if p.i < p.t.len() {
            return Err(format!("unexpected {:?}", p.t[p.i]));
        }
        Ok(Formula(e))
    }

    /// Evaluate with `get` resolving property keys (or names via `prop("...")`).
    pub fn eval(&self, get: &dyn Fn(&str) -> V, today: NaiveDate) -> Result<V, String> {
        eval(&self.0, get, today)
    }
}

fn eval(e: &Expr, get: &dyn Fn(&str) -> V, today: NaiveDate) -> Result<V, String> {
    Ok(match e {
        Expr::Lit(v) => v.clone(),
        Expr::Ref(k) => get(k),
        Expr::Unary(op, x) => {
            let v = eval(x, get, today)?;
            match *op {
                "-" => V::Num(-v.num().unwrap_or(0.0)),
                _ => V::Bool(!v.truthy()),
            }
        }
        Expr::Bin(op, a, b) => {
            let (a, b) = (eval(a, get, today)?, eval(b, get, today)?);
            match *op {
                "&&" => V::Bool(a.truthy() && b.truthy()),
                "||" => V::Bool(a.truthy() || b.truthy()),
                "==" => V::Bool(eq(&a, &b)),
                "!=" => V::Bool(!eq(&a, &b)),
                "<" | "<=" | ">" | ">=" => {
                    let ord = order(&a, &b);
                    V::Bool(match (*op, ord) {
                        (_, None) => false,
                        ("<", Some(o)) => o.is_lt(),
                        ("<=", Some(o)) => o.is_le(),
                        (">", Some(o)) => o.is_gt(),
                        (_, Some(o)) => o.is_ge(),
                    })
                }
                "+" => match (&a, &b) {
                    (V::Date(d), x) => x.num().map_or(V::Null, |n| V::Date(*d + chrono::Duration::days(n as i64))),
                    (V::Text(_), _) | (_, V::Text(_)) if a.num().is_none() || b.num().is_none() => V::Text(a.text() + &b.text()),
                    _ => V::Num(a.num().unwrap_or(0.0) + b.num().unwrap_or(0.0)),
                },
                "-" => match (&a, &b) {
                    (V::Date(x), V::Date(y)) => V::Num((*x - *y).num_days() as f64),
                    (V::Date(d), x) => x.num().map_or(V::Null, |n| V::Date(*d - chrono::Duration::days(n as i64))),
                    _ => V::Num(a.num().unwrap_or(0.0) - b.num().unwrap_or(0.0)),
                },
                "*" => V::Num(a.num().unwrap_or(0.0) * b.num().unwrap_or(0.0)),
                "/" => match b.num() {
                    Some(d) if d != 0.0 => V::Num(a.num().unwrap_or(0.0) / d),
                    _ => V::Null,
                },
                _ => match b.num() {
                    Some(d) if d != 0.0 => V::Num(a.num().unwrap_or(0.0) % d),
                    _ => V::Null,
                },
            }
        }
        Expr::Call(f, args) => {
            let vals: Vec<V> = args.iter().map(|a| eval(a, get, today)).collect::<Result<_, _>>()?;
            let n = |i: usize| vals.get(i).and_then(V::num);
            match f.as_str() {
                "if" => {
                    if vals.len() != 3 {
                        return Err("if(condition, then, else)".into());
                    }
                    if vals[0].truthy() {
                        vals[1].clone()
                    } else {
                        vals[2].clone()
                    }
                }
                "prop" => match vals.first() {
                    Some(V::Text(name)) => get(name),
                    _ => return Err("prop(\"Property name\")".into()),
                },
                "round" => {
                    let p = 10f64.powi(n(1).unwrap_or(0.0) as i32);
                    n(0).map_or(V::Null, |x| V::Num((x * p).round() / p))
                }
                "floor" => n(0).map_or(V::Null, |x| V::Num(x.floor())),
                "ceil" => n(0).map_or(V::Null, |x| V::Num(x.ceil())),
                "abs" => n(0).map_or(V::Null, |x| V::Num(x.abs())),
                "min" => vals.iter().filter_map(V::num).fold(None, |m: Option<f64>, x| Some(m.map_or(x, |m| m.min(x)))).map_or(V::Null, V::Num),
                "max" => vals.iter().filter_map(V::num).fold(None, |m: Option<f64>, x| Some(m.map_or(x, |m| m.max(x)))).map_or(V::Null, V::Num),
                "sum" => V::Num(vals.iter().filter_map(V::num).sum()),
                "len" | "length" => V::Num(vals.first().map_or(0, |v| v.text().chars().count()) as f64),
                "concat" => V::Text(vals.iter().map(V::text).collect()),
                "lower" => V::Text(vals.first().map(V::text).unwrap_or_default().to_lowercase()),
                "upper" => V::Text(vals.first().map(V::text).unwrap_or_default().to_uppercase()),
                "contains" => V::Bool(vals.len() == 2 && vals[0].text().to_lowercase().contains(&vals[1].text().to_lowercase())),
                "empty" => V::Bool(vals.first().is_none_or(|v| matches!(v, V::Null) || v.text().is_empty())),
                "today" | "now" => V::Date(today),
                "date" => match vals.first() {
                    Some(V::Date(d)) => V::Date(*d),
                    Some(v) => NaiveDate::parse_from_str(&v.text(), "%Y-%m-%d").map_or(V::Null, V::Date),
                    None => V::Null,
                },
                "days_until" => match vals.first() {
                    Some(V::Date(d)) => V::Num((*d - today).num_days() as f64),
                    _ => V::Null,
                },
                "days_between" => match (vals.first(), vals.get(1)) {
                    (Some(V::Date(a)), Some(V::Date(b))) => V::Num((*b - *a).num_days() as f64),
                    _ => V::Null,
                },
                "format" | "text" => V::Text(vals.first().map(V::text).unwrap_or_default()),
                other => return Err(format!("unknown function `{other}`")),
            }
        }
    })
}

fn eq(a: &V, b: &V) -> bool {
    match (a.num(), b.num()) {
        (Some(x), Some(y)) if !matches!(a, V::Text(_)) || !matches!(b, V::Text(_)) => (x - y).abs() < 1e-9,
        _ => a.text().eq_ignore_ascii_case(&b.text()),
    }
}

fn order(a: &V, b: &V) -> Option<std::cmp::Ordering> {
    match (a, b) {
        (V::Date(x), V::Date(y)) => Some(x.cmp(y)),
        (V::Null, _) | (_, V::Null) => None,
        _ => match (a.num(), b.num()) {
            (Some(x), Some(y)) => x.partial_cmp(&y),
            _ => Some(a.text().to_lowercase().cmp(&b.text().to_lowercase())),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(src: &str) -> V {
        let today = NaiveDate::from_ymd_opt(2026, 11, 25).unwrap();
        let get = |k: &str| match k {
            "value" => V::Num(1200.0),
            "probability" => V::Num(40.0),
            "status" => V::Text("Won".into()),
            "Close date" | "close" => V::Date(NaiveDate::from_ymd_opt(2026, 12, 1).unwrap()),
            "progress" => V::Num(0.5),
            _ => V::Null,
        };
        Formula::parse(src).unwrap().eval(&get, today).unwrap()
    }

    #[test]
    fn arithmetic_and_precedence() {
        assert_eq!(run("value * probability / 100"), V::Num(480.0));
        assert_eq!(run("1 + 2 * 3"), V::Num(7.0));
        assert_eq!(run("(1 + 2) * 3"), V::Num(9.0));
        assert_eq!(run("-value + 200"), V::Num(-1000.0));
        assert_eq!(run("10 / 0"), V::Null);
    }

    #[test]
    fn logic_text_and_dates() {
        assert_eq!(run("if(status == \"won\", value, 0)"), V::Num(1200.0), "text compares ignore case");
        assert_eq!(run("days_until(close)"), V::Num(6.0));
        assert_eq!(run("days_until(prop(\"Close date\")) < 7 && !empty(status)"), V::Bool(true));
        assert_eq!(run("round(progress * 100) + \"%\""), V::Text("50%".into()));
        assert_eq!(run("close + 7"), V::Date(NaiveDate::from_ymd_opt(2026, 12, 8).unwrap()));
        assert_eq!(run("close - today()"), V::Num(6.0));
        assert_eq!(run("concat(upper(status), \"-\", 3)"), V::Text("WON-3".into()));
        assert_eq!(run("max(1, value, 3)"), V::Num(1200.0));
    }

    #[test]
    fn errors_are_reported() {
        assert!(Formula::parse("1 +").is_err());
        assert!(Formula::parse("if(1, 2").is_err());
        let f = Formula::parse("nope(1)").unwrap();
        assert!(f.eval(&|_| V::Null, NaiveDate::from_ymd_opt(2026, 1, 1).unwrap()).is_err());
    }
}
