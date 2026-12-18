//! Draws a QR code for the interface to show.

use std::fmt::Write;

use qrcode::{Color, EcLevel, QrCode};
use serde::Serialize;
use zeroize::Zeroizing;

use crate::error::{Error, Result};

/// The blank border a scanner needs around the code, in squares.
const MARGIN: usize = 4;

/// The dark squares as one SVG path, on a grid of `size` by `size` that
/// includes the margin. Whoever sees it can read what the code says.
#[derive(Serialize)]
pub struct QrView {
    size: usize,
    path: Zeroizing<String>,
}

pub fn draw(text: &str) -> Result<QrView> {
    let code = QrCode::with_error_correction_level(text, EcLevel::M)
        .map_err(|_| Error::invalid("This account's names are too long for a QR code. Shorten them first."))?;
    let width = code.width();
    let colors = code.to_colors();
    // Sized up front so growing does not leave copies of it behind.
    let mut path = Zeroizing::new(String::with_capacity(colors.len() * 12));
    for (y, row) in colors.chunks(width).enumerate() {
        let mut x = 0;
        while x < width {
            let run = row[x..].iter().take_while(|c| **c == Color::Dark).count();
            if run > 0 {
                let _ = write!(path, "M{} {}h{run}v1h-{run}z", x + MARGIN, y + MARGIN);
            }
            x += run.max(1);
        }
    }
    Ok(QrView { size: width + 2 * MARGIN, path })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::import::find_qr_codes;
    use image::{GrayImage, Luma};

    /// Paints the path the way the interface does, a few pixels per square.
    fn painted(view: &QrView, scale: usize) -> GrayImage {
        let side = (view.size * scale) as u32;
        let mut image = GrayImage::from_pixel(side, side, Luma([255]));
        for run in view.path.split('M').filter(|run| !run.is_empty()) {
            let (at, rest) = run.split_once('h').unwrap();
            let (x, y) = at.split_once(' ').unwrap();
            let (x, y): (usize, usize) = (x.parse().unwrap(), y.parse().unwrap());
            let length: usize = rest.split_once('v').unwrap().0.parse().unwrap();
            assert_eq!(rest, format!("{length}v1h-{length}z"));
            for px in x * scale..(x + length) * scale {
                for py in y * scale..(y + 1) * scale {
                    image.put_pixel(px as u32, py as u32, Luma([0]));
                }
            }
        }
        image
    }

    #[test]
    fn a_scanner_reads_back_what_was_drawn() {
        let secret = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".repeat(2);
        for text in ["otpauth://totp/a?secret=JBSWY3DPEHPK3PXP".to_string(), format!("otpauth://totp/Example%20Co:me%40example.com?secret={secret}&issuer=Example%20Co&algorithm=SHA512&digits=8&period=60")] {
            let view = draw(&text).unwrap();
            let found = find_qr_codes(&painted(&view, 4));
            assert_eq!(found.len(), 1);
            assert_eq!(found[0].as_str(), text);
        }
    }

    #[test]
    fn the_margin_stays_empty() {
        let view = draw("otpauth://totp/a?secret=JBSWY3DPEHPK3PXP").unwrap();
        let image = painted(&view, 1);
        let side = view.size as u32;
        for i in 0..side {
            for edge in (0..MARGIN as u32).chain(side - MARGIN as u32..side) {
                assert_eq!((image.get_pixel(i, edge).0, image.get_pixel(edge, i).0), ([255], [255]));
            }
        }
    }

    #[test]
    fn text_that_cannot_fit_is_refused() {
        assert!(draw(&"x".repeat(4000)).is_err());
    }
}
