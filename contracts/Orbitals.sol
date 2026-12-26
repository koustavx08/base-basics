// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";

/// @notice Six individually numbered planets. No fees, admin or mutable metadata.
contract Orbitals is ERC721 {
    error UnknownPlanet();
    error WrongNetwork();

    constructor() ERC721("Orbitals", "ORBT") {
        if (block.chainid != 84532) revert WrongNetwork();
    }

    function mint(uint256 id) external {
        if (id == 0 || id > 6) revert UnknownPlanet();
        _safeMint(msg.sender, id);
    }

    function owners() external view returns (address[6] memory result) {
        for (uint256 i; i < 6; ++i) result[i] = _ownerOf(i + 1);
    }

    function tokenURI(uint256 id) public view override returns (string memory) {
        _requireOwned(id);
        return preview(id);
    }

    function preview(uint256 id) public pure returns (string memory) {
        if (id == 0 || id > 6) revert UnknownPlanet();
        string[6] memory names = [string("Tidal"), "Ember", "Halo", "Bloom", "Solstice", "Mirage"];
        string[6] memory colors = [string("46deff"), "ff7056", "b495ff", "4df6b7", "ffca52", "ff8fcb"];
        string[6] memory skies = [string("081d59"), "4c152b", "201452", "053743", "492644", "421454"];
        string[6] memory tilts = [string("-24"), "19", "-44", "36", "-8", "58"];
        string memory name = names[id-1];
        string memory tilt = tilts[id-1];
        bytes memory svg = abi.encodePacked(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 300" color="#', colors[id-1], '">',
            '<defs><radialGradient id="sky"><stop stop-color="currentColor"/><stop offset="1" stop-color="#', skies[id-1], '"/></radialGradient>',
            '<radialGradient id="globe" cx=".28" cy=".2" r=".82"><stop stop-color="#fff"/><stop offset=".46" stop-color="currentColor"/><stop offset="1" stop-color="#100c3c"/></radialGradient>',
            '<clipPath id="edge"><circle r="86"/></clipPath>',
            '<path id="star" d="M0-9Q0 0 8 0Q0 0 0 9Q0 0-8 0Q0 0 0-9" fill="white"/></defs>',
            '<rect width="300" height="300" fill="url(#sky)"/><rect width="300" height="300" fill="#06092c" opacity=".42"/>',
            '<path d="M24 36h2m32 16h2m43-34h3m94 6h2m72 113h2M80 272h2m52 12h2M28 226h3m226 37h3M265 65h1M14 125h1M186 257h2M46 96h1" stroke="#fff" stroke-width="2"/>',
            '<use href="#star" x="49" y="72"/><use href="#star" x="219" y="43"/><use href="#star" x="238" y="233"/>'
        );
        svg = abi.encodePacked(svg,
            '<g transform="translate(150 150) rotate(', tilt, ')">',
            '<g fill="none" stroke="currentColor"><ellipse rx="136" ry="34" stroke-width="9"/><ellipse rx="123" ry="26" stroke-width="2"/></g>',
            '<circle r="86" fill="url(#globe)" stroke="currentColor"/>',
            '<g clip-path="url(#edge)" fill="none" stroke="#fff"><path d="M-88-66Q0-36 88-66M-92-40Q0-11 92-40M-85 47Q0 85 85 47" opacity=".24" stroke-width="11"/>',
            '<path d="M-90-41Q0-3 90-41M-87 60Q0 91 87 60" stroke-width="3" opacity=".38"/>',
            '<path d="M-94 13Q0 55 94 13" stroke="#100633" stroke-width="17" opacity=".5"/></g>',
            '<g fill="none" stroke="#fff"><path d="M-136 0a136 34 0 0 0 272 0" stroke-width="9"/>',
            '<path d="M-123 0a123 26 0 0 0 246 0M-144 0a144 40 0 0 0 288 0" stroke-width="2"/></g>',
            '<circle cx="-78" cy="-81" r="13" fill="url(#globe)"/><circle cx="46" cy="102" r="6" fill="currentColor"/></g></svg>'
        );
        bytes memory metadata = abi.encodePacked(
            '{"name":"Orbitals #', Strings.toString(id), ' - ', name,
            '","description":"One of six onchain worlds on Base Sepolia.","attributes":[{"trait_type":"World","value":"',
            name, '"},{"trait_type":"Ring tilt","value":"', tilt, ' degrees"}],"image":"data:image/svg+xml;base64,',
            Base64.encode(svg), '"}'
        );
        return string.concat("data:application/json;base64,", Base64.encode(metadata));
    }
}
