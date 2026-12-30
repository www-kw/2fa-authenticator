//! A logo the user chose for an account or folder, instead of the automatic one.

use data_encoding::BASE64;
use image::{codecs::png::PngEncoder, imageops::FilterType, ExtendedColorType, ImageEncoder};
use serde::{Deserialize, Serialize};

use crate::{
    error::{Error, Result},
    import::load_image,
};

/// Logos are drawn at up to 84 pixels, and screens can be scaled up.
const IMAGE_SIDE: u32 = 128;
const MAX_NAME_CHARS: usize = 40;
/// Far more than an image of `IMAGE_SIDE` can need.
const MAX_IMAGE_CHARS: usize = 160 * 1024;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", content = "value", rename_all = "camelCase")]
pub enum Logo {
    /// The name of a logo or icon built into the interface. A name it does not
    /// know is shown as the automatic logo.
    Builtin(String),
    /// A small PNG as base64, always made by `from_image`.
    Image(String),
}

impl Logo {
    pub fn builtin(name: &str) -> Result<Self> {
        let logo = Self::Builtin(name.into());
        logo.is_valid().then_some(logo).ok_or_else(|| Error::invalid("That logo is not available."))
    }

    /// Decodes a picture the user picked and draws it again, small. Nothing of
    /// the original file is kept, so the interface only ever shows our own PNG.
    /// Makes a logo that the interface sent safe to keep. The interface is not trusted: a name
    /// is checked, and a picture is drawn again, even one this side handed out a moment ago.
    pub fn checked(self) -> Result<Self> {
        match self {
            Self::Builtin(name) => Self::builtin(&name),
            Self::Image(data) => {
                let refused = || Error::invalid("That image could not be used.");
                if data.len() > MAX_IMAGE_CHARS {
                    return Err(refused());
                }
                Self::from_image(&BASE64.decode(data.as_bytes()).map_err(|_| refused())?)
            }
        }
    }

    pub fn from_image(file: &[u8]) -> Result<Self> {
        let picture = load_image(file)?;
        let fits = picture.width().max(picture.height()) <= IMAGE_SIDE;
        let small = if fits { picture } else { picture.resize(IMAGE_SIDE, IMAGE_SIDE, FilterType::CatmullRom) }.into_rgba8();
        let mut png = vec![];
        PngEncoder::new(&mut png)
            .write_image(small.as_raw(), small.width(), small.height(), ExtendedColorType::Rgba8)
            .map_err(|_| Error::invalid("That image could not be used."))?;
        Ok(Self::Image(BASE64.encode(&png)))
    }

    /// For logos that arrive in a backup file, which someone else may have made.
    pub fn is_valid(&self) -> bool {
        match self {
            Self::Builtin(name) => {
                let allowed = |c: char| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-';
                (1..=MAX_NAME_CHARS).contains(&name.len()) && name.chars().all(allowed)
            }
            Self::Image(data) => {
                data.len() <= MAX_IMAGE_CHARS && BASE64.decode(data.as_bytes()).is_ok_and(|png| png.starts_with(b"\x89PNG"))
            }
        }
    }

    /// Roughly how many bytes this takes in the saved file.
    pub fn stored_len(&self) -> usize {
        let (Self::Builtin(text) | Self::Image(text)) = self;
        text.len() + 64
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{DynamicImage, ImageFormat, Rgba, RgbaImage};

    fn picture(width: u32, height: u32, format: ImageFormat) -> Vec<u8> {
        let image = RgbaImage::from_fn(width, height, |x, y| Rgba([(x % 256) as u8, (y % 256) as u8, 90, 255]));
        let mut file = std::io::Cursor::new(vec![]);
        // JPEG has no transparency.
        DynamicImage::ImageRgba8(image).to_rgb8().write_to(&mut file, format).unwrap();
        file.into_inner()
    }

    #[test]
    fn pictures_are_redrawn_small_and_keep_their_shape() {
        for (format, width, height, expected) in [
            (ImageFormat::Png, 1000, 500, (128, 64)),
            (ImageFormat::Jpeg, 300, 900, (43, 128)),
            (ImageFormat::Png, 16, 16, (16, 16)),
        ] {
            let Logo::Image(data) = Logo::from_image(&picture(width, height, format)).unwrap() else { panic!() };
            let png = BASE64.decode(data.as_bytes()).unwrap();
            let small = image::load_from_memory_with_format(&png, ImageFormat::Png).unwrap();
            assert_eq!((small.width(), small.height()), expected);
            assert!(Logo::Image(data).is_valid());
        }
    }

    #[test]
    fn files_that_are_not_pictures_are_refused() {
        for file in [&b""[..], b"not a picture", b"<svg xmlns='http://www.w3.org/2000/svg'/>", b"\x89PNG\r\n\x1a\nbroken"] {
            assert!(Logo::from_image(file).is_err());
        }
    }

    #[test]
    fn only_plain_names_and_real_pngs_are_valid() {
        assert!(Logo::builtin("github").is_ok() && Logo::builtin("icon-home").is_ok());
        for name in ["", "GitHub", "a b", "../x", "<img>", &"a".repeat(41)] {
            assert!(Logo::builtin(name).is_err(), "{name:?}");
        }
        for data in ["", "not base64!", "aGVsbG8=", &"A".repeat(MAX_IMAGE_CHARS + 4)] {
            assert!(!Logo::Image(data.into()).is_valid(), "{:?}", &data[..data.len().min(12)]);
        }
    }

    #[test]
    fn a_logo_from_the_interface_is_checked_or_drawn_again() {
        assert_eq!(Logo::Builtin("github".into()).checked().unwrap(), Logo::Builtin("github".into()));
        assert!(Logo::Builtin("../x".into()).checked().is_err());
        let big = BASE64.encode(&picture(600, 300, ImageFormat::Png));
        let Logo::Image(kept) = Logo::Image(big).checked().unwrap() else { panic!() };
        let small = image::load_from_memory(&BASE64.decode(kept.as_bytes()).unwrap()).unwrap();
        assert_eq!((small.width(), small.height()), (128, 64));
        for data in ["", "not base64!", "aGVsbG8=", &"A".repeat(MAX_IMAGE_CHARS + 4)] {
            assert!(Logo::Image(data.into()).checked().is_err());
        }
    }

    #[test]
    fn saved_form_is_stable() {
        let json = serde_json::to_string(&Logo::Builtin("github".into())).unwrap();
        assert_eq!(json, r#"{"kind":"builtin","value":"github"}"#);
        assert_eq!(serde_json::from_str::<Logo>(r#"{"kind":"image","value":"x"}"#).unwrap(), Logo::Image("x".into()));
    }
}
